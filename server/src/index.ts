import path from 'node:path';
import type { SerializedGameSnapshot } from 'shared/logic/gameSnapshot';
import type { RoleName } from 'shared/logic/types';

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

type RoomPlayer = {
	id: string;
	name: string;
	role: RoleName | null;
	joinedAt: string;
	updatedAt: string;
};

type Room = {
	id: string;
	createdAt: string;
	updatedAt: string;
	playerCount: number;
	sessionId: string;
	players: RoomPlayer[];
	revision: number;
	updatedBy: string | null;
	gameSnapshot: SerializedGameSnapshot | null;
	phaseEvents: unknown[];
};

const sessions = new Map<string, Session>();
const rooms = new Map<string, Room>();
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
			'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
			'access-control-allow-headers': 'content-type',
			...init?.headers,
		},
	});
}

function createSession(playerCount: number): Session {
	const session: Session = {
		id: crypto.randomUUID(),
		createdAt: new Date().toISOString(),
		playerCount,
		actions: [],
	};
	sessions.set(session.id, session);
	return session;
}

function getSession(id: string) {
	const session = sessions.get(id);
	if (!session) return null;
	return session;
}

function getOrCreateRoom(id: string, playerCount = 3) {
	const existing = rooms.get(id);
	if (existing) return existing;
	const now = new Date().toISOString();
	const session = createSession(playerCount);
	const room: Room = {
		id,
		createdAt: now,
		updatedAt: now,
		playerCount,
		sessionId: session.id,
		players: [],
		revision: 0,
		updatedBy: null,
		gameSnapshot: null,
		phaseEvents: [],
	};
	rooms.set(room.id, room);
	return room;
}

function roomResponse(room: Room) {
	return {
		...room,
		session: getSession(room.sessionId),
	};
}

function upsertPlayer(room: Room, input: { playerId: string; playerName: string; role?: RoleName | null }) {
	if (input.role && room.players.some(player => player.id !== input.playerId && player.role === input.role)) {
		return `${input.role} is already claimed in ${room.id}`;
	}
	const now = new Date().toISOString();
	const existing = room.players.find(player => player.id === input.playerId);
	if (existing) {
		existing.name = input.playerName;
		existing.role = input.role ?? null;
		existing.updatedAt = now;
	} else {
		room.players.push({
			id: input.playerId,
			name: input.playerName,
			role: input.role ?? null,
			joinedAt: now,
			updatedAt: now,
		});
	}
	room.updatedAt = now;
	return null;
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
			GET: () => json({ ok: true, sessions: sessions.size, rooms: rooms.size }),
			OPTIONS: () => json({ ok: true }),
		},
		'/sessions': {
			POST: async request => {
				const input = await readJson<{ playerCount?: number }>(request);
				const playerCount = input.playerCount ?? 3;
				if (![2, 3, 4].includes(playerCount)) {
					return json({ ok: false, error: 'playerCount must be 2, 3, or 4' }, { status: 400 });
				}
				const session = createSession(playerCount);
				return json({ ok: true, session });
			},
			OPTIONS: () => json({ ok: true }),
		},
		'/rooms/:id': {
			GET: request => {
				const room = rooms.get(request.params.id);
				if (!room) return json({ ok: false, error: 'Room not found' }, { status: 404 });
				return json({ ok: true, room: roomResponse(room) });
			},
			OPTIONS: () => json({ ok: true }),
		},
		'/rooms/:id/join': {
			POST: async request => {
				const input = await readJson<{
					playerId?: string;
					playerName?: string;
					role?: RoleName | null;
					playerCount?: number;
				}>(request);
				if (!input.playerId) return json({ ok: false, error: 'playerId is required' }, { status: 400 });
				const playerCount = input.playerCount ?? 3;
				if (![2, 3, 4].includes(playerCount)) {
					return json({ ok: false, error: 'playerCount must be 2, 3, or 4' }, { status: 400 });
				}
				const room = getOrCreateRoom(request.params.id, playerCount);
				const error = upsertPlayer(room, {
					playerId: input.playerId,
					playerName: input.playerName || 'Player',
					role: input.role ?? null,
				});
				if (error) return json({ ok: false, error }, { status: 409 });
				return json({ ok: true, room: roomResponse(room) });
			},
			OPTIONS: () => json({ ok: true }),
		},
		'/rooms/:id/state': {
			PUT: async request => {
				const room = rooms.get(request.params.id);
				if (!room) return json({ ok: false, error: 'Room not found' }, { status: 404 });
				const input = await readJson<{
					playerId?: string;
					gameSnapshot?: SerializedGameSnapshot;
					phaseEvents?: unknown[];
					resetSession?: boolean;
				}>(request);
				if (!input.playerId) return json({ ok: false, error: 'playerId is required' }, { status: 400 });
				if (!input.gameSnapshot) return json({ ok: false, error: 'gameSnapshot is required' }, { status: 400 });
				if (input.resetSession) {
					const session = createSession(input.gameSnapshot.players.length);
					room.sessionId = session.id;
				}
				room.playerCount = input.gameSnapshot.players.length;
				room.gameSnapshot = input.gameSnapshot;
				room.phaseEvents = input.phaseEvents ?? room.phaseEvents;
				room.revision += 1;
				room.updatedAt = new Date().toISOString();
				room.updatedBy = input.playerId;
				return json({ ok: true, room: roomResponse(room) });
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
