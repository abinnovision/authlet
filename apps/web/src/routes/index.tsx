import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery } from "urql";

import { CreateItemDocument, ItemsDocument } from "@/hooks/graphql/items.gen";

import type { SubmitEventHandler } from "react";

function HomePage() {
	const [name, setName] = useState("");
	const [{ data, fetching }] = useQuery({ query: ItemsDocument });
	const [, createItem] = useMutation(CreateItemDocument);

	const handleSubmit: SubmitEventHandler<HTMLFormElement> = (e) => {
		e.preventDefault();

		if (!name.trim()) {
			return;
		}

		void createItem({ name: name.trim() }).then(() => {
			setName("");
		});
	};

	return (
		<div className="flex min-h-screen items-center justify-center">
			<div className="w-full max-w-md space-y-8 p-8">
				<div className="text-center">
					<h1 className="text-4xl font-bold">Welcome</h1>
					<p className="mt-2 text-gray-600">
						Your fullstack application is ready.
					</p>
				</div>

				<form className="flex gap-2" onSubmit={handleSubmit}>
					<input
						className="flex-1 rounded border px-3 py-2"
						placeholder="New item name..."
						type="text"
						value={name}
						onChange={(e) => {
							setName(e.target.value);
						}}
					/>
					<button
						className="rounded bg-black px-4 py-2 text-white"
						type="submit"
					>
						Add
					</button>
				</form>

				{fetching ? (
					<p className="text-center text-gray-500">Loading...</p>
				) : (
					<ul className="space-y-2">
						{data?.items.map((item) => (
							<li className="rounded border p-3" key={item.id}>
								<span className="font-medium">{item.name}</span>
								{item.description ? (
									<span className="ml-2 text-gray-500">{item.description}</span>
								) : null}
							</li>
						))}
					</ul>
				)}
			</div>
		</div>
	);
}

export const Route = createFileRoute("/")({
	component: HomePage,
});
