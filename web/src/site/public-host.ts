/** Hosts that serve the static site. A CloudFront hostname is the preview; the custom domains are the stable site. */
export function isPublicHostname(hostname: string) {
  return (
    hostname === "blackboard-research.com" ||
    hostname === "www.blackboard-research.com" ||
    hostname.endsWith(".cloudfront.net")
  );
}

/**
 * The A-Lab demo: the site's `/demo/`, or `?demo=1` anywhere. `/app/` is the workspace, except an old demo
 * deep link (`/app/?state=`), which still opens the demo.
 */
export function showsDemo(location: { pathname: string; search: string }) {
  const params = new URLSearchParams(location.search);
  if (params.has("demo")) return params.get("demo") !== "0";
  return /^\/demo(\/|$)/.test(location.pathname) || params.has("state");
}
