/** Hosts that serve the static site. A CloudFront hostname is the preview; the custom domains are the stable site. */
export function isPublicHostname(hostname: string) {
  return (
    hostname === "blackboard-research.com" ||
    hostname === "www.blackboard-research.com" ||
    hostname.endsWith(".cloudfront.net")
  );
}

/** The A-Lab demo: the public site's app, or `?demo=1` anywhere. `?workspace=1` or `?env=` keeps the workspace. */
export function showsDemo(location: { hostname: string; search: string }) {
  const params = new URLSearchParams(location.search);
  if (params.has("demo")) return params.get("demo") !== "0";
  return isPublicHostname(location.hostname) && !params.has("workspace") && !params.has("env");
}
