"""Create or update the chat proxy. The OpenRouter key is read from the environment and stored in Secrets Manager. It is never printed."""

import json
import os
import sys
import time
import zipfile
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

SECRET_ID = "blackboard/openrouter"
# A model reply can take longer than CloudFront's old 30 second read. The function waits with the origin.
CHAT_TIMEOUT = 120
ROLE_NAME = "blackboard-chat"
FUNCTION_NAME = "blackboard-chat"
ORIGINS = ["https://blackboard-research.com", "https://www.blackboard-research.com", "https://lukass16.github.io"]


def key_from_env():
    key = os.environ.get("OPENROUTER_API_KEY", "")
    if not key.startswith("sk-or-"):
        sys.stderr.write("OPENROUTER_API_KEY is missing\n")
        sys.exit(1)
    return key


def put_secret(client, key):
    payload = json.dumps({"OPENROUTER_API_KEY": key})
    try:
        client.create_secret(Name=SECRET_ID, SecretString=payload)
    except ClientError as error:
        if error.response["Error"]["Code"] != "ResourceExistsException":
            raise
        client.put_secret_value(SecretId=SECRET_ID, SecretString=payload)
    described = client.describe_secret(SecretId=SECRET_ID)
    return described["ARN"]


def ensure_role(iam, secret_arn):
    trust = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Principal": {"Service": "lambda.amazonaws.com"},
                "Action": "sts:AssumeRole",
            }
        ],
    }
    try:
        role = iam.create_role(RoleName=ROLE_NAME, AssumeRolePolicyDocument=json.dumps(trust))
        role_arn = role["Role"]["Arn"]
    except ClientError as error:
        if error.response["Error"]["Code"] != "EntityAlreadyExists":
            raise
        role_arn = iam.get_role(RoleName=ROLE_NAME)["Role"]["Arn"]
    iam.put_role_policy(
        RoleName=ROLE_NAME,
        PolicyName="blackboard-chat",
        PolicyDocument=json.dumps(
            {
                "Version": "2012-10-17",
                "Statement": [
                    {
                        "Effect": "Allow",
                        "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
                        "Resource": "arn:aws:logs:*:*:*",
                    },
                    {
                        "Effect": "Allow",
                        "Action": "secretsmanager:GetSecretValue",
                        "Resource": secret_arn,
                    },
                ],
            }
        ),
    )
    return role_arn


def zip_bundle(path):
    buffer = Path("/tmp/blackboard-chat.zip")
    if buffer.exists():
        buffer.unlink()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(path, "index.js")
    return buffer.read_bytes()


def ensure_function(lambda_client, role_arn, code):
    kwargs = {
        "FunctionName": FUNCTION_NAME,
        "Runtime": "nodejs22.x",
        "Role": role_arn,
        "Handler": "index.handler",
        "Timeout": CHAT_TIMEOUT,
        "MemorySize": 256,
        "Environment": {"Variables": {"SECRET_ID": SECRET_ID}},
        "Code": {"ZipFile": code},
    }
    created = False
    for _ in range(12):
        try:
            lambda_client.create_function(**kwargs)
            created = True
            break
        except ClientError as error:
            code_name = error.response["Error"]["Code"]
            if code_name in {"ResourceConflictException", "ResourceInUseException"}:
                created = False
                break
            if code_name != "InvalidParameterValueException":
                raise
            time.sleep(5)
    else:
        sys.stderr.write("the role was not ready\n")
        sys.exit(1)
    if not created:
        lambda_client.update_function_code(FunctionName=FUNCTION_NAME, ZipFile=code)
        waiter = lambda_client.get_waiter("function_updated")
        waiter.wait(FunctionName=FUNCTION_NAME)
        lambda_client.update_function_configuration(
            FunctionName=FUNCTION_NAME,
            Timeout=CHAT_TIMEOUT,
            MemorySize=256,
            Environment={"Variables": {"SECRET_ID": SECRET_ID}},
        )
        waiter.wait(FunctionName=FUNCTION_NAME)
    # A small account concurrency quota cannot reserve executions and still
    # keep ten unreserved. The function still runs on the shared pool.
    try:
        lambda_client.put_function_concurrency(FunctionName=FUNCTION_NAME, ReservedConcurrentExecutions=2)
    except ClientError as error:
        if error.response["Error"]["Code"] != "InvalidParameterValueException":
            raise
    config = lambda_client.get_function_configuration(FunctionName=FUNCTION_NAME)
    names = sorted((config.get("Environment") or {}).get("Variables") or {})
    if "OPENROUTER_API_KEY" in names:
        sys.stderr.write("refusing to leave the key in the function environment\n")
        sys.exit(1)
    return config["FunctionArn"]


def allow_public(lambda_client, statement_id, action, extra):
    try:
        lambda_client.add_permission(
            FunctionName=FUNCTION_NAME,
            StatementId=statement_id,
            Action=action,
            Principal="*",
            **extra,
        )
    except ClientError as error:
        if error.response["Error"]["Code"] != "ResourceConflictException":
            raise


def ensure_url(lambda_client):
    # Function URLs need both permissions. InvokeFunctionUrl alone returns 403.
    allow_public(lambda_client, "blackboard-chat-public", "lambda:InvokeFunctionUrl", {"FunctionUrlAuthType": "NONE"})
    allow_public(lambda_client, "blackboard-chat-invoke", "lambda:InvokeFunction", {"InvokedViaFunctionUrl": True})
    cors = {
        "AllowOrigins": ORIGINS,
        "AllowMethods": ["GET", "POST"],
        "AllowHeaders": ["content-type"],
        "MaxAge": 86400,
    }
    try:
        created = lambda_client.create_function_url_config(
            FunctionName=FUNCTION_NAME,
            AuthType="NONE",
            Cors=cors,
        )
        return created["FunctionUrl"]
    except ClientError as error:
        if error.response["Error"]["Code"] != "ResourceConflictException":
            raise
        lambda_client.update_function_url_config(FunctionName=FUNCTION_NAME, AuthType="NONE", Cors=cors)
        found = lambda_client.get_function_url_config(FunctionName=FUNCTION_NAME)
        return found["FunctionUrl"]


def main():
    key = key_from_env()
    bundle = Path(sys.argv[1])
    if not bundle.is_file():
        sys.stderr.write("bundle missing\n")
        sys.exit(1)
    session = boto3.session.Session()
    secrets = session.client("secretsmanager")
    iam = session.client("iam")
    lambda_client = session.client("lambda")
    secret_arn = put_secret(secrets, key)
    role_arn = ensure_role(iam, secret_arn)
    # A new role cannot be assumed for a few seconds.
    import time

    time.sleep(10)
    ensure_function(lambda_client, role_arn, zip_bundle(bundle))
    url = ensure_url(lambda_client)
    sys.stdout.write(url.strip() + "\n")


if __name__ == "__main__":
    main()
