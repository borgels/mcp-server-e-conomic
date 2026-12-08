# Development

## Verification

Run checks without real credentials:

```sh
npm run typecheck
npm test
npm run build
```

Run the optional live GET smoke test with demo or real credentials:

```sh
ECONOMIC_APP_SECRET_TOKEN="demo" ECONOMIC_AGREEMENT_GRANT_TOKEN="demo" npm run smoke:live
```

Call every read tool of `./gateway` on every target it may read against
e-conomic's public demo agreement (both tokens `demo`; the demo agreement has
the SuperUser role). It prints one line per call and never the data:

```sh
npm run check:demo
```

## API Sources

- REST docs: <https://restdocs.e-conomic.com/>
- OpenAPI docs: <https://apis.e-conomic.com/>
- Developer hub: <https://developer.visma.com/api/e-conomic>
- Authentication: <https://www.e-conomic.com/developer/authentication>

See also [CONTRIBUTING.md](../CONTRIBUTING.md).
