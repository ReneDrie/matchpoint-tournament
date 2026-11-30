## MODIFIED Requirements

### Requirement: SVG logo upload

An Administrator SHALL be able to upload, replace and show a sponsor logo as SVG of at most 2 MB. The system SHALL parse the SVG and keep only allowlisted presentational elements and attributes. It SHALL reject with 422 files with DTDs, scripts, event handlers, `foreignObject`, or any external or `javascript:` reference (also when namespaced or entity-encoded). Uploaded files SHALL be served with `nosniff` and a sandboxing Content-Security-Policy.

#### Scenario: Logo with script tag

- **WHEN** an SVG containing `<script>` is uploaded
- **THEN** the response is 422

#### Scenario: Namespaced script

- **WHEN** an SVG containing `<svg:script xmlns:svg="http://www.w3.org/2000/svg">` is uploaded
- **THEN** the response is 422

#### Scenario: Entity-encoded javascript URL

- **WHEN** an SVG contains `href="javascript&#58;alert(1)"`
- **THEN** the response is 422

#### Scenario: Opening a logo directly

- **WHEN** a browser opens an uploaded logo URL
- **THEN** the response carries `X-Content-Type-Options: nosniff` and a CSP with `sandbox`
