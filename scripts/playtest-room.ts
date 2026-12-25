import { actionCardsByRole } from 'shared/logic/cards/actionCards';
import type Game from 'shared/logic/Game';
import { serializeGame, type SerializedGameSnapshot } from 'shared/logic/gameSnapshot';
import type { RoleName } from 'shared/logic/types';

type LoggedAction = {
	id: number;
	at: string;
	role?: string;
	type: string;
	label: string;
	payload?: unknown;
};

export type Room = {
	id: string;
	playerCount: number;
	sessionId: string;
	revision: number;
	updatedBy: string | null;
	gameSnapshot: SerializedGameSnapshot | null;
	session: { id: string; actions: LoggedAction[] };
};

const apiBase = (Bun.env.PLAYTEST_API_BASE ?? `http://localhost:${Bun.env.API_PORT ?? 6041}`).replace(/\/$/, '');

export function createRoomClient({
	roomId,
	playerId,
	playerCount,
}: {
	roomId: string;
	playerId: string;
	playerCount: number;
}) {
	async function status() {
		try {
			await apiJson('/status');
		} catch (error) {
			throw new Error(
				`Memory server is not reachable at ${apiBase}. Start it with bun run dev:server or bun run dev.\n${String(error)}`,
			);
		}
	}

	async function joinRoom(role: RoleName) {
		const data = await apiJson<{ room: Room }>(`/rooms/${roomId}/join`, {
			method: 'POST',
			body: JSON.stringify({
				playerId: `${playerId}-${role}`,
				playerName: role,
				role,
				playerCount,
			}),
		});
		return data.room;
	}

	async function getRoom() {
		const data = await apiJson<{ room: Room }>(`/rooms/${roomId}`);
		return data.room;
	}

	async function publish(game: Game) {
		const data = await apiJson<{ room: Room }>(`/rooms/${roomId}/state`, {
			method: 'PUT',
			body: JSON.stringify({
				playerId,
				gameSnapshot: serializeGame(game),
				phaseEvents: [],
			}),
		});
		return data.room;
	}

	async function logAction(sessionId: string, action: Omit<LoggedAction, 'id' | 'at'>) {
		const data = await apiJson<{ action: LoggedAction }>(`/sessions/${sessionId}/actions`, {
			method: 'POST',
			body: JSON.stringify(action),
		});
		return data.action;
	}

	return { status, joinRoom, getRoom, publish, logAction };
}

export function discardActionCard(game: Game, role: RoleName) {
	const roleData = game.data.roles[role].data;
	const [cardId] = roleData.actionHand;
	if (!cardId) return null;
	roleData.actionHand = roleData.actionHand.slice(1);
	roleData.actionDiscard.push(cardId);
	const card = actionCardsByRole[role].find(item => item.id === cardId);
	return card ? { id: card.id, name: card.name } : { id: cardId };
}

async function apiJson<T = unknown>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(apiBase + path, {
		...init,
		headers: {
			'content-type': 'application/json',
			...init?.headers,
		},
	});
	const data = await response.json();
	if (!response.ok || data.ok === false) throw new Error(data.error ?? `Request failed: ${response.status}`);
	return data as T;
}
