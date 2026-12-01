import { EntityFocusedAppException } from "@abinnovision/nestjs-exceptions/entity";

import type {
	AppExceptionOptsWithoutMeta,
	HttpAwareException,
} from "@abinnovision/nestjs-exceptions";
import type { EntityName } from "@abinnovision/nestjs-exceptions/entity";

interface ValidationExceptionArgs {
	entity: EntityName;
	message: string;
}

/**
 * Reference exception for business-rule violations tied to a specific entity
 * (e.g. unique-constraint conflicts, invalid state transitions). Renders as
 * HTTP 422 and a stable `COMMON__VALIDATION_FAILED` code.
 *
 * Use this as the template for domain exceptions: extend
 * {@link EntityFocusedAppException}, set a `DOMAIN__ERROR_NAME` code, and
 * implement {@link HttpAwareException} for the status/headers.
 */
export class ValidationException
	extends EntityFocusedAppException
	implements HttpAwareException
{
	public readonly code = "COMMON__VALIDATION_FAILED";
	public readonly httpStatus = 422;

	public constructor(
		args: ValidationExceptionArgs,
		opts?: AppExceptionOptsWithoutMeta,
	) {
		super(
			{ entity: args.entity, entityId: "" },
			(displayName) => `${displayName}: ${args.message}`,
			opts,
		);
	}
}
