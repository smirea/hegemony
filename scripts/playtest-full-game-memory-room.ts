#!/usr/bin/env bun
import Game from 'shared/logic/Game';
import { GamePhaseEnum, RoleEnum, type RoleName } from 'shared/logic/types';
import { createRoomClient, discardActionCard, type Room } from './playtest-room';

const roomId = `full-playtest-${Date.now().toString(36)}`;
const playerCount = 3;
const { status, joinRoom, getRoom, publish, logAction } = createRoomClient({
	roomId,
	playerId: 'memory-full-playtest',
	playerCount,
});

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

	room = await getRoom();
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

await main();
