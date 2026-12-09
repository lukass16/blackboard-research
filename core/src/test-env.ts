// Test setup: an agent's shell may export these; they would route local-graph commands to the service.
for (const name of ["LILAC_SERVER", "LILAC_GRAPH", "LILAC_API_TOKEN"]) delete process.env[name];
