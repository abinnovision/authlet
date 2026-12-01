import { redirect, withParams } from "./http.js";

import type { Sealer } from "./seal.js";
import type {
	AuthletOptions,
	AuthletUser,
	AuthorizeError,
	Resolvable,
} from "./types.js";
import type { AuthletUrls } from "./urls.js";

/** Everything an endpoint needs for one request. */
interface Context<TAuthorization, TUser extends AuthletUser> {
	req: Request;
	urls: AuthletUrls;
	sealer: Sealer;
	options: AuthletOptions<TAuthorization, TUser>;
}

const resolve = <T extends string>(value: Resolvable<T>, req: Request): T =>
	typeof value === "function" ? value(req) : value;

/**
 * The user signed in to this browser. Requests carrying an `Authorization` header never count,
 * or a client could use its access token to approve a new client for itself.
 */
const getBrowserUser = async <TUser extends AuthletUser>({
	req,
	options,
}: {
	req: Request;
	options: Pick<AuthletOptions<never, TUser>, "getUser">;
}): Promise<TUser | null> =>
	req.headers.has("Authorization") ? null : await options.getUser(req);

/** Sends the browser to the app's consent page, with a sealed consent or an error. */
const toConsentPage = (
	{
		req,
		options,
	}: { req: Request; options: Pick<AuthletOptions, "consentPage"> },
	params: { consent: string } | { error: AuthorizeError },
	status: 302 | 303 = 302,
): Response =>
	redirect(withParams(resolve(options.consentPage, req), params), status);

export { getBrowserUser, resolve, toConsentPage };
export type { Context };
