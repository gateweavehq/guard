import { createDb, type Database } from "../db";

/**
 * `db`, and how many statements have been asked of D1 through it. D1 allows an invocation a fixed
 * number of queries (1,000 in its documented limits), and what comes after the last one fails, so a
 * run that takes more work as data grows has to stop before that. A batch counts as its statements.
 */
export function countingQueries(db: Database): { db: Database; asked: () => number } {
	let asked = 0;
	// `batch` reads its statements' own fields, so it gets the ones it was made from.
	const made = new WeakMap<object, D1PreparedStatement>();

	function watched(statement: D1PreparedStatement): D1PreparedStatement {
		const proxy = new Proxy(statement, {
			get(target, key) {
				const value: unknown = Reflect.get(target, key, target);
				if (typeof value !== "function") return value;
				if (key === "bind") {
					return (...values: unknown[]) =>
						watched(Reflect.apply(value, target, values) as D1PreparedStatement);
				}
				if (key === "all" || key === "raw" || key === "first" || key === "run") {
					return (...args: unknown[]) => {
						asked += 1;
						return Reflect.apply(value, target, args) as unknown;
					};
				}
				return value.bind(target);
			},
		});
		made.set(proxy, statement);
		return proxy;
	}

	const client = new Proxy(db.$client, {
		get(target, key) {
			const value: unknown = Reflect.get(target, key, target);
			if (typeof value !== "function") return value;
			if (key === "prepare") {
				return (query: string) =>
					watched(Reflect.apply(value, target, [query]) as D1PreparedStatement);
			}
			if (key === "batch") {
				return (statements: D1PreparedStatement[]) => {
					asked += statements.length;
					return Reflect.apply(value, target, [
						statements.map((statement) => made.get(statement) ?? statement),
					]) as unknown;
				};
			}
			return value.bind(target);
		},
	});

	return { db: createDb(client), asked: () => asked };
}
