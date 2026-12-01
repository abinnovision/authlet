import { GraphQLProvider } from "@internal/ui";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "./globals.css";
import { routeTree } from "./routeTree.gen";

const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}

// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
const rootElement = document.getElementById("root")!;

createRoot(rootElement).render(
	<StrictMode>
		<GraphQLProvider graphqlEndpoint={import.meta.env.GRAPHQL_ENDPOINT}>
			<RouterProvider router={router} />
		</GraphQLProvider>
	</StrictMode>,
);
