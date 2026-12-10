"""Host the Blackboard site and chat proxy on AWS.

The OpenRouter key is read from the environment and stored in Secrets Manager.
This script never prints it.
"""

import json
import mimetypes
import os
import re
import sys
import time
from pathlib import Path

import boto3
from botocore.exceptions import ClientError

import deploy

BUCKET = "blackboard-site-381549360075"
ZONE_NAME = "blackboard-research.com."
APEX = "blackboard-research.com"
WWW = "www.blackboard-research.com"
CLOUDFRONT_ZONE = "Z2FDTNDATAQYW2"
ACCOUNT = "381549360075"
COMMENT = "blackboard-research"


def say(text):
    if "sk-or-" in text:
        sys.stderr.write("refusing to print a secret\n")
        sys.exit(1)
    sys.stdout.write(text + "\n")
    sys.stdout.flush()


def content_type(path: Path):
    if path.suffix == ".woff2":
        return "font/woff2"
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed or "application/octet-stream"


def cache_control(path: Path):
    if path.suffix == ".html" or path.name in {"landing.css", "landing.js", "data-room.css", "data-room.js"}:
        return "no-cache"
    # Media names carry their version (blackboard-demo-v6.mp4), so a new cut is a new key.
    if "/assets/" in path.as_posix() or path.parent.name == "media":
        return "public, max-age=31536000, immutable"
    return "public, max-age=3600"


def check_media(s3, dist: Path, prefix: str):
    """Stop before publishing a landing page whose film is neither in dist/ nor already in the bucket."""
    for name in re.findall(r'src="/(media/[^"]+)"', (dist / "index.html").read_text()):
        if (dist / name).is_file():
            continue
        try:
            s3.head_object(Bucket=BUCKET, Key=f"{prefix}{name}")
        except ClientError:
            sys.stderr.write(f"{name} is not in {dist} or the bucket: copy it to site/{name} and build again\n")
            sys.exit(1)


def ensure_bucket(s3, region):
    try:
        s3.head_bucket(Bucket=BUCKET)
    except ClientError:
        s3.create_bucket(Bucket=BUCKET, CreateBucketConfiguration={"LocationConstraint": region})
    s3.put_public_access_block(
        Bucket=BUCKET,
        PublicAccessBlockConfiguration={
            "BlockPublicAcls": True,
            "IgnorePublicAcls": True,
            "BlockPublicPolicy": True,
            "RestrictPublicBuckets": True,
        },
    )
    return f"{BUCKET}.s3.{region}.amazonaws.com"


def upload_site(s3, root: Path, prefix: str = ""):
    count = 0
    for path in root.rglob("*"):
        if not path.is_file() or path.name == "CNAME":
            continue
        key = f"{prefix}{path.relative_to(root).as_posix()}"
        s3.upload_file(
            str(path),
            BUCKET,
            key,
            ExtraArgs={"ContentType": content_type(path), "CacheControl": cache_control(path)},
        )
        count += 1
    return count


def origin_access(cf):
    found = cf.list_origin_access_controls().get("OriginAccessControlList", {}).get("Items", [])
    for item in found:
        if item["Name"] == "blackboard-site":
            return item["Id"]
    created = cf.create_origin_access_control(
        OriginAccessControlConfig={
            "Name": "blackboard-site",
            "OriginAccessControlOriginType": "s3",
            "SigningBehavior": "always",
            "SigningProtocol": "sigv4",
            "Description": "Blackboard static site",
        }
    )
    return created["OriginAccessControl"]["Id"]


def managed_policy(cf, kind, name):
    marker = None
    while True:
        kwargs = {"Type": "managed"}
        if marker:
            kwargs["Marker"] = marker
        if kind == "cache":
            page = cf.list_cache_policies(**kwargs)["CachePolicyList"]
            for item in page["Items"]:
                if item["CachePolicy"]["CachePolicyConfig"]["Name"] == name:
                    return item["CachePolicy"]["Id"]
        else:
            page = cf.list_origin_request_policies(**kwargs)["OriginRequestPolicyList"]
            for item in page["Items"]:
                if item["OriginRequestPolicy"]["OriginRequestPolicyConfig"]["Name"] == name:
                    return item["OriginRequestPolicy"]["Id"]
        marker = page.get("NextMarker")
        if not marker:
            break
    raise SystemExit(f"missing managed policy {name}")


def find_distribution(cf):
    marker = None
    while True:
        page = cf.list_distributions(**({"Marker": marker} if marker else {}))
        listing = page.get("DistributionList", {})
        for item in listing.get("Items", []):
            if item.get("Comment") == COMMENT:
                return item["Id"], item["DomainName"]
        marker = listing.get("NextMarker")
        if not marker:
            return None, None


def viewer_function(cf):
    # The custom domains keep the objects at the bucket root. The default hostname is the preview:
    # its pages live under preview/, and chat on that host asks the model to write artefacts.
    # The S3 origin has no index documents, so a folder URL like /data-room/ maps to its index.html.
    code = """
function handler(event) {
  var request = event.request;
  var host = (request.headers.host && request.headers.host.value) || "";
  var preview = host.indexOf(".cloudfront.net") !== -1;
  if (preview) request.headers["x-blackboard-preview"] = { value: "1" };
  var uri = request.uri;
  if (uri === "/chat" || uri === "/paper") return request;
  if (uri === "/app" || uri === "/app/") uri = "/app/index.html";
  else if (uri.indexOf("/app/") === 0 && uri.indexOf(".") === -1) uri = "/app/index.html";
  else if (uri.charAt(uri.length - 1) === "/") uri += "index.html";
  else if (uri.lastIndexOf(".") < uri.lastIndexOf("/")) {
    return { statusCode: 301, statusDescription: "Moved Permanently", headers: { location: { value: uri + "/" } } };
  }
  if (preview) {
    if (uri === "/" || uri === "/index.html") uri = "/preview/index.html";
    else if (uri.indexOf("/preview/") !== 0) uri = "/preview" + uri;
  }
  request.uri = uri;
  return request;
}
""".strip()
    name = "blackboard-routes"
    listed = cf.list_functions().get("FunctionList", {}).get("Items", [])
    for item in listed:
        if item["Name"] == name:
            etag = cf.describe_function(Name=name)["ETag"]
            cf.update_function(Name=name, IfMatch=etag, FunctionConfig={"Comment": COMMENT, "Runtime": "cloudfront-js-2.0"}, FunctionCode=code)
            etag = cf.describe_function(Name=name)["ETag"]
            cf.publish_function(Name=name, IfMatch=etag)
            return cf.describe_function(Name=name, Stage="LIVE")["FunctionSummary"]["FunctionMetadata"]["FunctionARN"]
    cf.create_function(
        Name=name,
        FunctionConfig={"Comment": COMMENT, "Runtime": "cloudfront-js-2.0"},
        FunctionCode=code,
    )
    etag = cf.describe_function(Name=name)["ETag"]
    cf.publish_function(Name=name, IfMatch=etag)
    return cf.describe_function(Name=name, Stage="LIVE")["FunctionSummary"]["FunctionMetadata"]["FunctionARN"]


def distribution_config(s3_domain, oac_id, function_url, cache_disabled, cache_optimized, all_viewer, function_arn, certificate=None):
    chat_domain = function_url.removeprefix("https://").rstrip("/")
    aliases = {"Quantity": 0}
    viewer = {"ViewerProtocolPolicy": "redirect-to-https"}
    if certificate:
        aliases = {"Quantity": 2, "Items": [APEX, WWW]}
        viewer["ViewerCertificate"] = {
            "ACMCertificateArn": certificate,
            "SSLSupportMethod": "sni-only",
            "MinimumProtocolVersion": "TLSv1.2_2021",
        }
    else:
        viewer["ViewerCertificate"] = {"CloudFrontDefaultCertificate": True}
    return {
        "CallerReference": "blackboard-research",
        "Comment": COMMENT,
        "Enabled": True,
        "Aliases": aliases,
        "DefaultRootObject": "index.html",
        "PriceClass": "PriceClass_100",
        "HttpVersion": "http2",
        "IsIPV6Enabled": True,
        "ViewerCertificate": viewer["ViewerCertificate"],
        "Origins": {
            "Quantity": 2,
            "Items": [
                {
                    "Id": "site",
                    "DomainName": s3_domain,
                    "OriginAccessControlId": oac_id,
                    "S3OriginConfig": {"OriginAccessIdentity": ""},
                },
                {
                    "Id": "chat",
                    "DomainName": chat_domain,
                    "CustomOriginConfig": {
                        "OriginProtocolPolicy": "https-only",
                        "OriginSslProtocols": {"Quantity": 1, "Items": ["TLSv1.2"]},
                        "HTTPPort": 80,
                        "HTTPSPort": 443,
                        "OriginReadTimeout": 60,
                    },
                },
            ],
        },
        "DefaultCacheBehavior": {
            "TargetOriginId": "site",
            "ViewerProtocolPolicy": "redirect-to-https",
            "AllowedMethods": {"Quantity": 2, "Items": ["GET", "HEAD"], "CachedMethods": {"Quantity": 2, "Items": ["GET", "HEAD"]}},
            "Compress": True,
            "CachePolicyId": cache_optimized,
            "FunctionAssociations": {
                "Quantity": 1,
                "Items": [{"FunctionARN": function_arn, "EventType": "viewer-request"}],
            },
        },
        "CacheBehaviors": {
            "Quantity": 1,
            "Items": [
                {
                    "PathPattern": "/chat",
                    "TargetOriginId": "chat",
                    "ViewerProtocolPolicy": "redirect-to-https",
                    "AllowedMethods": {
                        "Quantity": 7,
                        "Items": ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"],
                        "CachedMethods": {"Quantity": 2, "Items": ["GET", "HEAD"]},
                    },
                    "Compress": True,
                    "CachePolicyId": cache_disabled,
                    "OriginRequestPolicyId": all_viewer,
                }
            ],
        },
    }


def allow_cloudfront(s3, distribution_id):
    s3.put_bucket_policy(
        Bucket=BUCKET,
        Policy=json.dumps(
            {
                "Version": "2012-10-17",
                "Statement": [
                    {
                        "Sid": "AllowCloudFront",
                        "Effect": "Allow",
                        "Principal": {"Service": "cloudfront.amazonaws.com"},
                        "Action": "s3:GetObject",
                        "Resource": f"arn:aws:s3:::{BUCKET}/*",
                        "Condition": {"StringEquals": {"AWS:SourceArn": f"arn:aws:cloudfront::{ACCOUNT}:distribution/{distribution_id}"}},
                    }
                ],
            }
        ),
    )


def ensure_paper_route(cf, distribution_id):
    """arXiv abstracts. Same origin as chat, and not rewritten onto the preview prefix."""
    current = cf.get_distribution_config(Id=distribution_id)
    config = current["DistributionConfig"]
    behaviors = config.setdefault("CacheBehaviors", {"Quantity": 0, "Items": []})
    items = behaviors.setdefault("Items", [])
    if any(item.get("PathPattern") == "/paper" for item in items):
        return
    chat = next(item for item in items if item.get("PathPattern") == "/chat")
    paper = json.loads(json.dumps(chat))
    paper["PathPattern"] = "/paper"
    items.append(paper)
    behaviors["Quantity"] = len(items)
    cf.update_distribution(Id=distribution_id, IfMatch=current["ETag"], DistributionConfig=config)


def ensure_preview_routing(cf, distribution_id, function_arn):
    """Chat on the preview hostname needs the same viewer function, so the model can write artefacts."""
    current = cf.get_distribution_config(Id=distribution_id)
    config = current["DistributionConfig"]
    association = {"Quantity": 1, "Items": [{"FunctionARN": function_arn, "EventType": "viewer-request"}]}
    changed = False
    if config["DefaultCacheBehavior"].get("FunctionAssociations") != association:
        config["DefaultCacheBehavior"]["FunctionAssociations"] = association
        changed = True
    for behavior in config.get("CacheBehaviors", {}).get("Items") or []:
        if behavior.get("PathPattern") == "/chat" and behavior.get("FunctionAssociations") != association:
            behavior["FunctionAssociations"] = association
            changed = True
    if changed:
        cf.update_distribution(Id=distribution_id, IfMatch=current["ETag"], DistributionConfig=config)


def raise_chat_timeout(cf, distribution_id):
    """Let a slow reply finish. Only the chat origin's read timeout changes, and only as far as the account allows."""
    current = cf.get_distribution_config(Id=distribution_id)
    config = current["DistributionConfig"]
    origins = (config.get("Origins") or {}).get("Items") or []
    chat = next((item for item in origins if item.get("Id") == "chat"), None)
    custom = chat.get("CustomOriginConfig") if chat else None
    if not custom:
        return
    for seconds in (120, 60):
        if custom.get("OriginReadTimeout") == seconds:
            say(f"chat timeout {seconds}")
            return
        custom["OriginReadTimeout"] = seconds
        try:
            cf.update_distribution(Id=distribution_id, IfMatch=current["ETag"], DistributionConfig=config)
            say(f"chat timeout {seconds}")
            return
        except ClientError as error:
            code = error.response["Error"]["Code"]
            if seconds == 60 or code not in {"InvalidArgument", "IllegalUpdate"}:
                raise


def ensure_distribution(cf, config):
    found_id, domain = find_distribution(cf)
    if found_id:
        current = cf.get_distribution_config(Id=found_id)
        merged = current["DistributionConfig"]
        # A full origin replacement drops fields CloudFront requires on update.
        # Attach the certificate once it is issued, and leave the working origins in place.
        want_cert = "ACMCertificateArn" in config["ViewerCertificate"]
        have_cert = "ACMCertificateArn" in merged["ViewerCertificate"]
        if want_cert and not have_cert:
            merged["Aliases"] = config["Aliases"]
            merged["ViewerCertificate"] = config["ViewerCertificate"]
            cf.update_distribution(Id=found_id, IfMatch=current["ETag"], DistributionConfig=merged)
        return found_id, domain
    created = cf.create_distribution(DistributionConfig=config)
    dist = created["Distribution"]
    return dist["Id"], dist["DomainName"]


def ensure_zone(route53, domain_name):
    zones = route53.list_hosted_zones_by_name(DNSName=ZONE_NAME).get("HostedZones", [])
    for zone in zones:
        if zone["Name"] == ZONE_NAME and not zone["Config"].get("PrivateZone"):
            zone_id = zone["Id"].split("/")[-1]
            break
    else:
        created = route53.create_hosted_zone(Name=ZONE_NAME, CallerReference=f"blackboard-{int(time.time())}")
        zone_id = created["HostedZone"]["Id"].split("/")[-1]
    nameservers = route53.get_hosted_zone(Id=zone_id)["DelegationSet"]["NameServers"]
    return zone_id, nameservers


def alias(name, target):
    return {
        "Action": "UPSERT",
        "ResourceRecordSet": {
            "Name": name,
            "Type": "A",
            "AliasTarget": {"HostedZoneId": CLOUDFRONT_ZONE, "DNSName": target, "EvaluateTargetHealth": False},
        },
    }


def alias6(name, target):
    record = alias(name, target)
    record["ResourceRecordSet"]["Type"] = "AAAA"
    return record


def ensure_cert(acm, route53, zone_id):
    arn = None
    for page in acm.get_paginator("list_certificates").paginate(CertificateStatuses=["PENDING_VALIDATION", "ISSUED"]):
        for item in page["CertificateSummaryList"]:
            if item["DomainName"] == APEX:
                arn = item["CertificateArn"]
                break
    if not arn:
        arn = acm.request_certificate(
            DomainName=APEX,
            SubjectAlternativeNames=[WWW],
            ValidationMethod="DNS",
        )["CertificateArn"]
    record = None
    for _ in range(20):
        described = acm.describe_certificate(CertificateArn=arn)["Certificate"]
        options = described.get("DomainValidationOptions", [])
        record = next((item.get("ResourceRecord") for item in options if item.get("ResourceRecord")), None)
        if record or described["Status"] == "ISSUED":
            break
        time.sleep(3)
    if record:
        route53.change_resource_record_sets(
            HostedZoneId=zone_id,
            ChangeBatch={
                "Changes": [
                    {
                        "Action": "UPSERT",
                        "ResourceRecordSet": {
                            "Name": record["Name"],
                            "Type": record["Type"],
                            "TTL": 300,
                            "ResourceRecords": [{"Value": record["Value"]}],
                        },
                    }
                ]
            },
        )
    status = acm.describe_certificate(CertificateArn=arn)["Certificate"]["Status"]
    return arn, status


def point_zone(route53, zone_id, cloudfront_domain):
    target = cloudfront_domain if cloudfront_domain.endswith(".") else cloudfront_domain + "."
    route53.change_resource_record_sets(
        HostedZoneId=zone_id,
        ChangeBatch={"Changes": [alias(APEX, target), alias6(APEX, target), alias(WWW, target), alias6(WWW, target)]},
    )


def main():
    preview = "--preview" in sys.argv[1:]
    args = [item for item in sys.argv[1:] if item != "--preview"]
    dist = Path(args[0]) if args else Path()
    bundle = Path(args[1]) if len(args) > 1 else Path()
    if not dist.is_dir() or not bundle.is_file():
        sys.stderr.write("need the built site directory and the lambda bundle\n")
        sys.exit(1)
    session = boto3.session.Session()
    s3 = session.client("s3")
    check_media(s3, dist, "preview/" if preview else "")
    secrets = session.client("secretsmanager")
    iam = session.client("iam")
    lambda_client = session.client("lambda")
    cf = session.client("cloudfront")

    # A later run can refresh the site without the key. The secret stays in Secrets Manager.
    if os.environ.get("OPENROUTER_API_KEY"):
        secret_arn = deploy.put_secret(secrets, deploy.key_from_env())
    else:
        secret_arn = secrets.describe_secret(SecretId=deploy.SECRET_ID)["ARN"]
    role_arn = deploy.ensure_role(iam, secret_arn)
    time.sleep(10)
    deploy.ensure_function(lambda_client, role_arn, deploy.zip_bundle(bundle))
    function_url = deploy.ensure_url(lambda_client).strip()

    s3_domain = ensure_bucket(s3, session.region_name)
    # The custom domains serve the bucket root. The CloudFront hostname serves preview/.
    count = upload_site(s3, dist, "preview/" if preview else "")
    function_arn = viewer_function(cf)

    # Preview publish stops here: no DNS change, no bucket-root replace.
    if preview:
        distribution_id, cloudfront_domain = find_distribution(cf)
        if not distribution_id:
            sys.exit(1)
        ensure_paper_route(cf, distribution_id)
        cf.create_invalidation(
            DistributionId=distribution_id,
            InvalidationBatch={
                "Paths": {"Quantity": 1, "Items": ["/preview/*"]},
                "CallerReference": str(time.time()),
            },
        )
        say(f"files {count}")
        say(f"cloudfront {cloudfront_domain}")
        say(f"distribution {distribution_id}")
        say(f"function {function_url}")
        return

    route53 = session.client("route53")
    acm = session.client("acm", region_name="us-east-1")
    oac_id = origin_access(cf)
    cache_disabled = managed_policy(cf, "cache", "Managed-CachingDisabled")
    cache_optimized = managed_policy(cf, "cache", "Managed-CachingOptimized")
    all_viewer = managed_policy(cf, "origin", "Managed-AllViewerExceptHostHeader")

    zone_id, nameservers = ensure_zone(route53, APEX)
    cert_arn, cert_status = ensure_cert(acm, route53, zone_id)
    config = distribution_config(
        s3_domain,
        oac_id,
        function_url,
        cache_disabled,
        cache_optimized,
        all_viewer,
        function_arn,
        certificate=cert_arn if cert_status == "ISSUED" else None,
    )
    distribution_id, cloudfront_domain = ensure_distribution(cf, config)
    ensure_paper_route(cf, distribution_id)
    ensure_preview_routing(cf, distribution_id, function_arn)
    raise_chat_timeout(cf, distribution_id)
    allow_cloudfront(s3, distribution_id)
    point_zone(route53, zone_id, cloudfront_domain)
    cf.create_invalidation(
        DistributionId=distribution_id,
        InvalidationBatch={"Paths": {"Quantity": 1, "Items": ["/*"]}, "CallerReference": str(time.time())},
    )
    say(f"files {count}")
    say(f"cloudfront {cloudfront_domain}")
    say(f"distribution {distribution_id}")
    say(f"certificate {cert_status}")
    say("nameservers " + " ".join(nameservers))
    say(f"function {function_url}")


if __name__ == "__main__":
    main()
