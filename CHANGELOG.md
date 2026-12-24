# Changelog

See [Versioning and releases](README.md#versioning-and-releases) for the release process.

## Unreleased

- The Commerce MCP clients, plugin and local purchase-case server now report the package version. The plugin checks that same version before allowing provider requests.
- Product names with set and model numbers, such as "LEGO Titanic 10294", are accepted. Names beside a street, town, postal code, phone number, order number or access key are refused before anything is sent.
- Boxes, parts, accessories, multi-packs, sold items and unavailable items no longer set an item's price.
- The comparison page shows how it read the condition and budget, and withdraws a confirmed quote when the listed price or condition changes.
- A failed Axioms renewal keeps the current connection when its access is still valid.
