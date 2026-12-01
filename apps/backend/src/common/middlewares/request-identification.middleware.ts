import { Injectable } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";

import type { NestMiddleware } from "@nestjs/common";
import type { Request, Response } from "express";

/**
 * Stamps every request with a unique id, exposed on `req.id` (consumed by the
 * pino `genReqId` hook) and echoed back to the client via the `x-request-id`
 * response header for correlation.
 */
@Injectable()
export class RequestIdentificationMiddleware implements NestMiddleware {
	public use(req: Request, res: Response, next: (error?: any) => void): void {
		const rid = uuidv4();

		req.id = rid;
		res.setHeader("x-request-id", rid);

		next();
	}
}
