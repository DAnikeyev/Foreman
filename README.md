# Foreman

**Early scaffold.** Foreman is an open-source kernel for running a small company of AI roles on one machine: roles defined by charters, a task board, timers, a run pipeline and a local web console. The process itself never calls a model. It queues self-contained prompts and checks what workers write back, so any coding agent can be the worker.

## Status

Early scaffold: the package type-checks, tests, builds and packs. Nothing else is here yet.

## Development

Requires Node 24 or newer.

```sh
npm ci
npm run check
```

`npm run check` type-checks, runs the tests, builds to `dist/`, then packs the result and installs the tarball into a scratch folder to prove the compiled package works on its own.

## License

MIT
