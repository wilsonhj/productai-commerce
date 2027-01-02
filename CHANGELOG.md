# Changelog

See [Versioning and releases](README.md#versioning-and-releases) for the release process.

## Unreleased

- The README now opens with a clickable gallery of Commerce demonstrations, plus a guide to testing a seller comparison on Product.ai.
- The Commerce MCP clients, plugin and local purchase-case server now report the package version. The plugin checks that same version before allowing provider requests.
- The Product Research Advisor skill compares exact models against a shopper's must-haves before shopping, with a source for each deciding fact. Changing a limit makes no provider call.
- The Product Research Advisor can compare one product across two to six uses. It shows the trade-offs first, adds them up only with the shopper's own weights, and names the most useful next check.
- A saved purchase case can be reopened in a later session with `case_load`, then compared, edited and checked again.
- The purchase-case page lists each seller's cost lines with their status and source, and the checkout brief returns them.
- The purchase decision names the cheaper offer most likely to change the first choice and what to check, even when there is a fallback.
- The shortlist has **Copy link**. It reopens the same products, baseline, requirements and seller choices, and never includes quotes, a ZIP or results.
- With live research on, each product page links to **Compare sellers**, which opens the seller check for that model. The shopper can change the condition, market and fulfillment, and approves each request before it is sent.
- A saved claim grade keeps the date it can be reused until and what would change it.
- Asking for more than six store checks at once now says what the limit is. A Commerce plugin reference that has expired is no longer described only as belonging to another connection.
- Members can connect Axioms through its public OAuth client. Connecting works when the provider signs people in on another site, and `offline_access` is requested without being required. Wrong Axioms settings are no longer described as an outage.
- Product names with set and model numbers, such as "LEGO Titanic 10294", are accepted. Names beside a street, town, postal code, phone number, order number or access key are refused before anything is sent.
- Boxes, parts, accessories, multi-packs, sold items and unavailable items no longer set an item's price. This covers parts named right after the item, such as "Sony WH-1000XM5 ear pads". A power supply, remote, stand or cable named after a catalog camera, keyboard or audio interface is covered too.
- A self-hosted operator who sets a server credential after connecting an account now gets that credential. The earlier connection used to block it, with no way to reconnect.
- One search result with a very long link no longer loses the rest of a purchase-case offer or policy search. That result is left out.
- A listing for a sibling model, such as an iPhone 16 Pro Max for "iPhone 16" or a Switch 2 for "Nintendo Switch", says **Check model** and shows no price.
- The comparison page shows how it read the condition and budget, and withdraws a confirmed quote when the listed price or condition changes.
- A failed Axioms renewal keeps the current connection when its access is still valid.
- Store offers from a paid Axioms plan, whose answers include the codes, are shown without them in the hosted plugin, on the publisher page and in the local purchase-case server. The discount, minimum spend, end date and test result are kept. Codes, and links that could contain one, are left out.
- An open-box, used or refurbished listing of the recommended product is grouped with the same item instead of the alternatives. A retailer page that says pickup is unavailable is no longer shown as offering it.
- The buying-options comparison reads "Fourth Generation" and "Gen4" as the same generation, keeps a seller's label such as "<Used>", and leaves out more accessories. A listing the retailer shows as out of stock says so.
- Retailer evidence now says that a published policy can limit or rule out returns, warranty cover or shipping, and that an availability note can mean sold out. Shopper forum threads and storefronts for other countries are no longer used as a US retailer's terms.
- Buying-options research was rewritten from a description of its behavior, together with its tests and validation guide. The form, the retailer notes and the result cards have new wording and spacing. Searches, prices and request limits work as before. Retailer notes now also recognize "sales taxes", "tax at checkout" and "warranties", and skip tax notes about imports or Canadian orders.
- The project is licensed under the Apache License 2.0.
