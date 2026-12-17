# Ansybl Schema

This directory contains the core JSON Schema definition and validation utilities for the Ansybl protocol.

## Contents

### Core Files

- **[ansybl-feed.schema.json](./ansybl-feed.schema.json)** - JSON Schema for Ansybl 1.0 feed documents
- **[ansybl-1.1.schema.json](./ansybl-1.1.schema.json)** - JSON Schema for every Ansybl 1.1 object (manifest, key bundle, head, index, chunk lines, entries)
- **[v1.1/](./v1.1/)** - Ansybl 1.1 reference code: canonical form, signing, a publisher, and a checker
- **[validator.js](./validator.js)** - Feed validation utilities
- **[parser.js](./parser.js)** - Feed parsing and processing
- **[generator.js](./generator.js)** - Feed generation utilities

### Features

- **[canonicalizer.js](./canonicalizer.js)** - Content canonicalization for consistent hashing
- **[signature.js](./signature.js)** - Cryptographic signature support
- **[keymanagement.js](./keymanagement.js)** - Key generation and management
- **[version-manager.js](./version-manager.js)** - Version compatibility handling
- **[media-handler.js](./media-handler.js)** - Media attachment processing

### Social Features

- **[social-interactions.js](./social-interactions.js)** - Like, share, and interaction handling
- **[social-metadata.js](./social-metadata.js)** - Social metadata management
- **[webmention-endpoint.js](./webmention-endpoint.js)** - Webmention protocol support
- **[webfinger.js](./webfinger.js)** - WebFinger discovery

### Infrastructure

- **[discovery-service.js](./discovery-service.js)** - Feed and node discovery
- **[webring-registry.js](./webring-registry.js)** - Webring network support
- **[dashboard.js](./dashboard.js)** - Monitoring dashboard
- **[monitoring.js](./monitoring.js)** - Metrics and health checks
- **[error-handler.js](./error-handler.js)** - Error handling utilities

### Migration & Compatibility

- **[migration-tools.js](./migration-tools.js)** - Tools for migrating from other platforms
- **[bridges/](./bridges/)** - Bridge implementations for other protocols

### Testing

- **[test/](./test/)** - Test suite for schema validation and utilities

## Installation

```bash
npm install
```

## Usage

### Validating a Feed

```javascript
import { validateFeed } from './validator.js';

const feed = { /* your feed data */ };
const result = validateFeed(feed);
```

### Generating a Feed

```javascript
import { generateFeed } from './generator.js';

const feed = generateFeed({
  // feed configuration
});
```

### Checking an Ansybl 1.1 feed

```bash
node v1.1/check.js <feed root directory or URL>
```

Verifies the key bundle and fingerprint, every signature, the hash chain, seals,
the head's counts and tip, and every object against `ansybl-1.1.schema.json`.
`node v1.1/make-example.js` regenerates `../examples/1.1/`.

### Running Tests

```bash
npm test
```

## Example Usage

See [example-usage.js](./example-usage.js) for detailed examples of using the schema utilities.

## Documentation

For the protocol specification, see the [documentation index](../docs/README.md).
