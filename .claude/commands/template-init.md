# Initialize Project from Template

Set up a new project from the service-template by replacing placeholders and configuring the repository.

## Guardrails

- Verify git status is clean before starting. Refuse to proceed if there are uncommitted changes.
- Must be on the `main` branch.
- Ask the user for all placeholder values before making any changes.
- Confirm the values with the user before proceeding.

## Placeholders

| Placeholder | Description | Location |
|---|---|---|
| `$PROJECT_NAME$` | Project name in kebab-case (e.g. `my-service`) | `docker-compose.yml`, `README.md`, `.env.example` (as `PROJECT_SLUG=$PROJECT_NAME$`) |
| `__GITOPS_REPO__` | GitOps repository name (e.g. `my-service-gitops`) | `.github/workflows/ci.yaml` |

## Steps

1. Verify git status is clean and on `main`.
2. Ask the user for values for each placeholder.
3. Confirm the values before proceeding.
4. Replace all placeholder occurrences in the listed files.
5. Run `make setup-dev`.
6. Create a commit: `feat: initialize from service-template`.
7. Print a summary of what was configured.

## Post-init Checklist

After initialization, remind the user to:

- Set the foundry custom properties on the repository (`foundry-project`, `foundry-artifact-registry: docker`, `foundry-profile: stack`) and merge the resulting foundry inventory PR, which publishes `FOUNDRY_REGISTRY_DOCKER` (`FOUNDRY_WIF_PROVIDER` is set at organization level)
- Install the token broker's GitHub App on the repository (tallyrelease releases with `contents:write pull_requests:write issues:read actions:read`) and create the labels `tallyrelease: pending`, `tallyrelease: released` and `tallyrelease: stale`
- Add project-specific dependencies to `apps/backend/package.json` and `apps/web/package.json`
- If the project adds a service with a host port, add the port key to the root `.env.example` with `# @port(n)` using the next free offset (empty value, no default), and mark any key computed from it `# @derived`. `setup-env.sh` rejects a `${...}` value carrying none of `@derived`, `@port(n)` or `@resolve`, a duplicate offset, and an offset at or beyond `PORT_BLOCK`.
