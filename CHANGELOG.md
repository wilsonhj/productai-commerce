# Changelog

See [Versioning and releases](README.md#versioning-and-releases) for the release process.

## Unreleased

- The Commerce MCP clients, plugin and local purchase-case server now report the package version. The plugin checks that same version before allowing provider requests.
- Members can connect Axioms through its public OAuth client. Connecting works when the provider signs people in on another site, and `offline_access` is requested without being required.
