import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import type { Database } from "../db";
import { schema } from "../db";
import { refusedByUnique } from "../db/query-failure";

// The library reads and then writes, so of two requests at once both find nothing. The unique
// indexes of migrations/0026_one_of_each.sql refuse the second write, and this says what that
// means to the person, in place of a fault of the server.

const REFUSED = [
	{
		model: "invitation",
		columns: ["invitation.organization_id", "invitation.email"],
		code: "INVITATION_ALREADY_PENDING",
		message: "An invitation to this address was just made. It is on its way.",
	},
	{
		model: "member",
		columns: ["member.organization_id", "member.user_id"],
		code: "ALREADY_A_MEMBER",
		message: "You are already a member of this workspace.",
	},
] as const;

type Made = ReturnType<ReturnType<typeof drizzleAdapter>>;

/** Better Auth's Drizzle adapter, with a refused twin answered as a conflict. */
export function databaseAdapter(db: Database) {
	const adapter = drizzleAdapter(db, { provider: "sqlite", schema });
	return (...options: Parameters<typeof adapter>) => answering(adapter(...options));
}

/**
 * The adapter, and the one its transaction hands on: accepting an invitation adds the member
 * through the latter, so it answers the same way.
 */
function answering(made: Made): Made {
	const create: Made["create"] = async (data) => {
		try {
			return await made.create(data);
		} catch (error) {
			const refused = REFUSED.find(
				({ model, columns }) => model === data.model && refusedByUnique(error, ...columns),
			);
			if (!refused) throw error;
			const { code, message } = refused;
			throw APIError.from("CONFLICT", { code, message });
		}
	};
	const transaction: Made["transaction"] = (work) =>
		made.transaction((inside) => work(answering(inside as Made)));
	return { ...made, create, transaction };
}
