#!/usr/bin/env bun
import Game from 'shared/logic/Game';
import { actionCardsByRole } from 'shared/logic/cards/actionCards';
import { serializeGame, type SerializedGameSnapshot } from 'shared/logic/gameSnapshot';
import { GamePhaseEnum, RoleEnum, type RoleName } from 'shared/logic/types';

type LoggedAction = {
	id: number;
	at: string;
	role?: string;
	type: string;
	label: string;
	payload?: unknown;
};

type Room = {
	id: string;
	playerCount: number;
	sessionId: string;
	revision: number;
	updatedBy: string | null;
	gameSnapshot: SerializedGameSnapshot | null;
	session: { id: string; actions: LoggedAction[] };
};

const apiBase = (Bun.env.PLAYTEST_API_BASE ?? `http://localhost:${Bun.env.API_PORT ?? 6041}`).replace(/\/$/, '');
const roomId = `full-playtest-${Date.now().toString(36)}`;
const playerCount = 3;
const playerId = 'memory-full-playtest';

async function main() {
	await status();
	let room = await joinRoom(RoleEnum.workingClass);
	await joinRoom(RoleEnum.middleClass);
	await joinRoom(RoleEnum.capitalist);

	const game = createGame();
	await publish(game);
	await logAction(room.sessionId, { type: 'game:start', label: 'Started full three-player playtest' });

	while (game.data.phase !== GamePhaseEnum.finished) {
		if (game.data.phase === GamePhaseEnum.action) {
			await playActionTurn(game, room.sessionId);
			await publish(game);
			continue;
		}
		if (game.data.phase === GamePhaseEnum.production) {
			await runProduction(game, room.sessionId);
			await publish(game);
			continue;
		}
		if (game.data.phase === GamePhaseEnum.elections) {
			await resolveElections(game, room.sessionId);
			await publish(game);
			continue;
		}
		if (game.data.phase === GamePhaseEnum.scoring) {
			await runScoring(game, room.sessionId);
			await publish(game);
			continue;
		}
		throw new Error(`Unexpected phase ${game.data.phase}`);
	}

	room = await getRoom(roomId);
	verifyRoom(room);
	console.log(
		[
			`full memory playtest ok`,
			`room=${room.id}`,
			`revision=${room.revision}`,
			`actions=${room.session.actions.length}`,
			`round=${room.gameSnapshot?.round}`,
			`phase=${room.gameSnapshot?.phase}`,
			`winners=${room.gameSnapshot?.winners.join(',')}`,
		].join(' '),
	);
}

function createGame() {
	const game = new Game({
		players: [
			{ name: 'Working Class', role: RoleEnum.workingClass },
			{ name: 'Middle Class', role: RoleEnum.middleClass },
			{ name: 'Capitalist Class', role: RoleEnum.capitalist },
		],
	});
	game.setupBoard();
	game.setupRound();
	game.data.turn = 1;
	game.data.currentRoleName = game.activeRoleNames[0] ?? null;
	return game;
}

async function playActionTurn(game: Game, sessionId: string) {
	const roleName = game.data.currentRoleName;
	if (!roleName) throw new Error('Action phase has no current role');
	const role = game.data.roles[roleName];

	if (!role.data.usedActions.includes('basic')) {
		game.runActionNow(`${roleName}:pass` as any);
		const discardedCard = discardActionCard(game, roleName);
		role.data.usedActions.push('basic');
		await logAction(sessionId, {
			type: `${roleName}:pass`,
			role: roleName,
			label: 'Auto pass main',
			payload: { discardedCard },
		});
	}

	if (!role.data.usedActions.includes('free')) {
		game.runActionNow(`${roleName}:skip` as any);
		role.data.usedActions.push('free');
		await logAction(sessionId, { type: `${roleName}:skip`, role: roleName, label: 'Auto skip free' });
	}

	finishRole(game, roleName);
	await logAction(sessionId, { type: `${roleName}:finish`, role: roleName, label: 'Auto finish role' });
}

async function runProduction(game: Game, sessionId: string) {
	game.data.phase = GamePhaseEnum.production;
	game.data.currentRoleName = null;
	game.produceGoodsAndServices();
	await logAction(sessionId, { type: 'game:productionProduceGoods', label: 'Auto production: goods and wages' });
	game.coverNeeds();
	await logAction(sessionId, { type: 'game:productionCoverNeeds', label: 'Auto production: needs' });
	game.checkImf();
	game.payTaxes();
	await logAction(sessionId, { type: 'game:productionPayTaxes', label: 'Auto production: taxes and IMF' });
	game.data.phase = GamePhaseEnum.elections;
}

async function resolveElections(game: Game, sessionId: string) {
	const proposals = Object.entries(game.data.board.policyProposals).filter(
		(entry): entry is [string, NonNullable<(typeof entry)[1]>] => Boolean(entry[1]),
	);
	if (proposals.length) {
		game.refillVotingBag();
		const input = Object.fromEntries(
			proposals.map(([policy, proposal]) => [
				policy,
				{
					preferences: Object.fromEntries(game.activeRoleNames.map(role => [role, proposal.role === role])),
					influence: {},
				},
			]),
		);
		game.resolveElections(input as any);
		await logAction(sessionId, { type: 'game:electionsCarryOut', label: 'Auto resolve elections', payload: input });
	} else {
		await logAction(sessionId, { type: 'game:electionsCarryOut', label: 'Auto skip elections' });
	}
	game.data.phase = GamePhaseEnum.scoring;
}

async function runScoring(game: Game, sessionId: string) {
	game.scoreRound();
	await logAction(sessionId, { type: 'game:scoringStart', label: `Auto scoring round ${game.data.round}` });
	game.cleanupRound();
	if (game.data.round >= 5) {
		game.finalizeGame();
		await logAction(sessionId, { type: 'game:end', label: 'Full three-player playtest complete' });
		return;
	}
	game.setupRound();
	game.data.turn = 1;
	game.data.phase = GamePhaseEnum.action;
	game.data.currentRoleName = game.activeRoleNames[0] ?? null;
	for (const role of Object.values(game.data.roles)) role.data.usedActions = [];
	await logAction(sessionId, { type: 'game:roundStart', label: `Round ${game.data.round} start` });
}

function finishRole(game: Game, roleName: RoleName) {
	const activeRoles = game.activeRoleNames;
	const index = activeRoles.indexOf(roleName);
	if (index < activeRoles.length - 1) {
		game.data.currentRoleName = activeRoles[index + 1];
		return;
	}
	for (const role of Object.values(game.data.roles)) role.data.usedActions = [];
	game.data.currentRoleName = null;
	if (game.data.turn >= 5) {
		game.data.phase = GamePhaseEnum.production;
		return;
	}
	game.data.currentRoleName = activeRoles[0] ?? null;
	game.data.turn += 1;
}

function discardActionCard(game: Game, role: RoleName) {
	const roleData = game.data.roles[role].data;
	const [cardId] = roleData.actionHand;
	if (!cardId) return null;
	roleData.actionHand = roleData.actionHand.slice(1);
	roleData.actionDiscard.push(cardId);
	const card = actionCardsByRole[role].find(item => item.id === cardId);
	return card ? { id: card.id, name: card.name } : { id: cardId };
}

function verifyRoom(room: Room) {
	if (!room.gameSnapshot) throw new Error('Room has no game snapshot');
	if (room.playerCount !== 3) throw new Error(`Expected a three-player room, got ${room.playerCount}`);
	if (room.gameSnapshot.phase !== GamePhaseEnum.finished)
		throw new Error(`Expected finished game, got ${room.gameSnapshot.phase}`);
	if (room.gameSnapshot.round !== 5) throw new Error(`Expected round 5, got ${room.gameSnapshot.round}`);
	if (!room.gameSnapshot.winners.length) throw new Error('Expected at least one winner');
	for (const role of [RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist] as const) {
		if (typeof room.gameSnapshot.finalScores[role] !== 'number') throw new Error(`Missing final score for ${role}`);
		if (!room.session.actions.some(action => action.type === `${role}:pass`))
			throw new Error(`Missing ${role} pass actions`);
		if (!room.session.actions.some(action => action.type === `${role}:skip`))
			throw new Error(`Missing ${role} skip actions`);
	}
	for (const type of [
		'game:productionProduceGoods',
		'game:productionCoverNeeds',
		'game:productionPayTaxes',
		'game:electionsCarryOut',
		'game:scoringStart',
		'game:end',
	]) {
		if (!room.session.actions.some(action => action.type === type)) throw new Error(`Missing ${type}`);
	}
	if (room.session.actions.length < 100)
		throw new Error(`Expected substantial action history, got ${room.session.actions.length}`);
}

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

async function getRoom(id: string) {
	const data = await apiJson<{ room: Room }>(`/rooms/${id}`);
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

await main();
