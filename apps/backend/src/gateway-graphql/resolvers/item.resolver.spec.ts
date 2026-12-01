import { describe, expect, it } from "vitest";

import { ItemResolver } from "./item.resolver.js";

describe("itemResolver", () => {
	const resolver = new ItemResolver();

	it("should return empty items initially", () => {
		expect(resolver.items()).toEqual([]);
	});

	it("should create an item", () => {
		const item = resolver.createItem("Test Item", "A description");

		expect(item).toMatchObject({
			name: "Test Item",
			description: "A description",
		});
		expect(item.id).toBeDefined();
		expect(item.createdAt).toBeInstanceOf(Date);
	});

	it("should create an item without description", () => {
		const item = resolver.createItem("No Desc");

		expect(item.name).toBe("No Desc");
		expect(item.description).toBeUndefined();
	});

	it("should list created items", () => {
		const items = resolver.items();

		expect(items.length).toBeGreaterThanOrEqual(2);
	});
});
