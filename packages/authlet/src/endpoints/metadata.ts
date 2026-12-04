import { json } from "../http.js";

import type { AuthletOptions, AuthletUser } from "../types.js";
import type { AuthletUrls } from "../urls.js";

/**
 * Authorization server metadata (RFC 8414), served at every discovery location. It also
 * carries the fields OpenID discovery requires, since some clients (MCP among them) read it from
 * `openid-configuration`; no ID tokens are issued.
 */
const authorizationServerMetadata = <TAuthorization, TUser extends AuthletUser>(
	urls: AuthletUrls,
	{
		fetchClientMetadata,
		scopes,
		tokens,
	}: AuthletOptions<TAuthorization, TUser>,
): Response =>
	json({
		issuer: urls.issuer,
		authorization_endpoint: urls.authorizationEndpoint,
		token_endpoint: urls.tokenEndpoint,
		registration_endpoint: urls.registrationEndpoint,
		jwks_uri: urls.jwksUri,
		response_types_supported: ["code"],
		grant_types_supported: ["authorization_code", "refresh_token"],
		code_challenge_methods_supported: ["S256"],
		token_endpoint_auth_methods_supported: ["none"],
		authorization_response_iss_parameter_supported: true,
		subject_types_supported: ["public"],
		id_token_signing_alg_values_supported: ["RS256"],
		...(fetchClientMetadata
			? { client_id_metadata_document_supported: true }
			: {}),
		...(scopes?.length ? { scopes_supported: [...scopes] } : {}),
		...(tokens.revoke
			? {
					revocation_endpoint: urls.revocationEndpoint,
					revocation_endpoint_auth_methods_supported: ["none"],
				}
			: {}),
	});

/** Protected resource metadata (RFC 9728) for the resource. */
const resourceMetadata = (
	urls: AuthletUrls,
	scopes: readonly string[] | undefined,
): Response =>
	json({
		resource: urls.resource,
		authorization_servers: [urls.issuer],
		bearer_methods_supported: ["header"],
		...(scopes?.length ? { scopes_supported: [...scopes] } : {}),
	});

const jwks = (): Response => json({ keys: [] });

export { authorizationServerMetadata, jwks, resourceMetadata };
