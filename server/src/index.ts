import path from 'node:path';

const apiPort = Number(Bun.env.API_PORT ?? 3000);
if (Number.isNaN(apiPort)) throw new Error('API_PORT must be a valid number');

type LoggedAction = {
	id: number;
	at: string;
	role?: string;
	type: string;
	label: string;
	payload?: unknown;
};

type Session = {
	id: string;
	createdAt: string;
	playerCount: number;
	actions: LoggedAction[];
};

const sessions = new Map<string, Session>();
const rootDir = path.resolve(import.meta.dir, '../..');

async function readJson<T>(request: Request): Promise<T> {
	const text = await request.text();
	return text ? JSON.parse(text) : ({} as T);
}

function json(data: unknown, init?: ResponseInit) {
	return Response.json(data, {
		...init,
		headers: {
			'access-control-allow-origin': '*',
			'access-control-allow-methods': 'GET,POST,OPTIONS',
			'access-control-allow-headers': 'content-type',
			...init?.headers,
		},
	});
}

function getSession(id: string) {
	const session = sessions.get(id);
	if (!session) return null;
	return session;
}

async function serveAsset(request: Request) {
	const url = new URL(request.url);
	const requestedPath = decodeURIComponent(url.pathname.replace(/^\/assets\//, ''));
	const filePath = path.resolve(rootDir, requestedPath);
	if (!filePath.startsWith(rootDir + path.sep))
		return json({ ok: false, error: 'Invalid asset path' }, { status: 400 });

	const file = Bun.file(filePath);
	if (!(await file.exists())) return json({ ok: false, error: 'Asset not found' }, { status: 404 });
	return new Response(file);
}

const server = Bun.serve({
	development: true,
	idleTimeout: 120,
	port: apiPort,
	routes: {
		'/status': {
			GET: () => json({ ok: true, sessions: sessions.size }),
			OPTIONS: () => json({ ok: true }),
		},
		'/sessions': {
			POST: async request => {
				const input = await readJson<{ playerCount?: number }>(request);
				const playerCount = input.playerCount ?? 3;
				if (![2, 3, 4].includes(playerCount)) {
					return json({ ok: false, error: 'playerCount must be 2, 3, or 4' }, { status: 400 });
				}
				const session: Session = {
					id: crypto.randomUUID(),
					createdAt: new Date().toISOString(),
					playerCount,
					actions: [],
				};
				sessions.set(session.id, session);
				return json({ ok: true, session });
			},
			OPTIONS: () => json({ ok: true }),
		},
		'/sessions/:id/actions': {
			GET: request => {
				const session = getSession(request.params.id);
				if (!session) return json({ ok: false, error: 'Session not found' }, { status: 404 });
				return json({ ok: true, actions: session.actions });
			},
			POST: async request => {
				const session = getSession(request.params.id);
				if (!session) return json({ ok: false, error: 'Session not found' }, { status: 404 });
				const input = await readJson<Omit<LoggedAction, 'id' | 'at'>>(request);
				const action: LoggedAction = {
					id: session.actions.length + 1,
					at: new Date().toISOString(),
					role: input.role,
					type: input.type,
					label: input.label,
					payload: input.payload,
				};
				session.actions.push(action);
				return json({ ok: true, action });
			},
			OPTIONS: () => json({ ok: true }),
		},
		'/assets/*': {
			GET: serveAsset,
			OPTIONS: () => json({ ok: true }),
		},
		'/*': () => json({ ok: false, error: 'Not found' }, { status: 404 }),
	},
});

console.log('Server running at:', server.url);
