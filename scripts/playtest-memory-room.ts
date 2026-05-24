#!/usr/bin/env bun
import Game from 'shared/logic/Game';
import {
	applyCardEffects,
	resolvePendingCardEffect,
	type AppliedCardEffect,
	type CardEffectResolution,
} from 'shared/logic/cardEffects';
import { actionCardsByRole, type ActionCard } from 'shared/logic/cards/actionCards';
import { createGameFromSnapshot, serializeGame, type SerializedGameSnapshot } from 'shared/logic/gameSnapshot';
import {
	GamePhaseEnum,
	PolicyEnum,
	RoleEnum,
	type PolicyName,
	type PolicyValue,
	type RoleName,
} from 'shared/logic/types';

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
const roomId = `playtest-${Date.now().toString(36)}`;
const playerCount = 4;
const playerId = 'memory-playtest';

async function main() {
	await status();
	let room = await joinRoom(RoleEnum.workingClass);
	await joinRoom(RoleEnum.middleClass);
	await joinRoom(RoleEnum.capitalist);
	await joinRoom(RoleEnum.state);

	const game = createGame(playerCount);
	await publish(game);

	const playId = crypto.randomUUID();
	const effects = playCard(game, RoleEnum.workingClass, 'working-class-action-immigration-reform-1');
	await logAction(room.sessionId, {
		type: 'workingClass:playCard',
		role: RoleEnum.workingClass,
		label: 'Played IMMIGRATION REFORM',
		payload: {
			playId,
			cardId: 'working-class-action-immigration-reform-1',
			effects,
		},
	});
	await publish(game);

	const pendingIndex = effects.findIndex(effect => pendingPolicyEffect(effect));
	if (pendingIndex === -1) throw new Error('Expected IMMIGRATION REFORM to need a policy decision');
	const resolution = choosePolicyResolution(game, pendingPolicyEffect(effects[pendingIndex])!);
	const resolved = resolvePendingCardEffect(game, RoleEnum.workingClass, effects[pendingIndex].effect, resolution);
	await logAction(room.sessionId, {
		type: 'workingClass:resolveCardEffect',
		role: RoleEnum.workingClass,
		label: 'Resolved policy effect',
		payload: {
			playId,
			effectIndex: pendingIndex,
			resolution,
			effects: resolved,
		},
	});
	await publish(game);

	finishRole(game, RoleEnum.workingClass);
	await logAction(room.sessionId, { type: 'workingClass:finish', role: RoleEnum.workingClass, label: 'Finish role' });
	await publish(game);

	for (const role of [RoleEnum.middleClass, RoleEnum.capitalist, RoleEnum.state] as const) {
		const discardedCard = passMain(game, role);
		await logAction(room.sessionId, {
			type: `${role}:pass`,
			role,
			label: 'Pass main',
			payload: { discardedCard },
		});
		skipFree(game, role);
		await logAction(room.sessionId, { type: `${role}:skip`, role, label: 'Skip free' });
		finishRole(game, role);
		await logAction(room.sessionId, { type: `${role}:finish`, role, label: 'Finish role' });
		await publish(game);
	}

	const choicePlayId = crypto.randomUUID();
	const choiceEffects = playCard(game, RoleEnum.workingClass, 'working-class-action-affordable-housing-1');
	await logAction(room.sessionId, {
		type: 'workingClass:playCard',
		role: RoleEnum.workingClass,
		label: 'Played AFFORDABLE HOUSING',
		payload: {
			playId: choicePlayId,
			cardId: 'working-class-action-affordable-housing-1',
			effects: choiceEffects,
		},
	});
	await publish(game);

	const choiceIndex = choiceEffects.findIndex(effect => pendingChoiceEffect(effect));
	if (choiceIndex === -1) throw new Error('Expected AFFORDABLE HOUSING to need a choice decision');
	const choiceResolved = resolvePendingCardEffect(game, RoleEnum.workingClass, choiceEffects[choiceIndex].effect, {
		type: 'choice',
		optionIndex: 0,
	});
	await logAction(room.sessionId, {
		type: 'workingClass:resolveCardEffect',
		role: RoleEnum.workingClass,
		label: 'Resolved choice effect',
		payload: {
			playId: choicePlayId,
			effectIndex: choiceIndex,
			resolution: { type: 'choice', optionIndex: 0 },
			effects: choiceResolved,
		},
	});
	await publish(game);

	const workerPlayId = crypto.randomUUID();
	const workerEffects = playCard(game, RoleEnum.workingClass, 'working-class-action-specialization-1');
	await logAction(room.sessionId, {
		type: 'workingClass:playCard',
		role: RoleEnum.workingClass,
		label: 'Played SPECIALIZATION',
		payload: {
			playId: workerPlayId,
			cardId: 'working-class-action-specialization-1',
			effects: workerEffects,
		},
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: workerPlayId,
		role: RoleEnum.workingClass,
		effects: workerEffects,
		label: 'Resolved worker type effect',
		find: effect => effect.note?.includes('worker type') || false,
		resolution: { type: 'worker-type', workerType: 'unskilled' },
	});
	await publish(game);

	const assignedWorker = game.data.roles.workingClass.data.workers.at(-1);
	if (!assignedWorker) throw new Error('Expected Specialization to add a worker');
	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: workerPlayId,
		role: RoleEnum.workingClass,
		effects: workerEffects,
		label: 'Resolved worker assignment effect',
		find: effect => effect.note?.includes('worker effect') || false,
		resolution: {
			type: 'worker-assignment',
			assignments: [{ target: 'company', workerId: assignedWorker.id, companyId: 'm-convenience-store-1' }],
		},
	});
	await publish(game);

	const targetPlayId = crypto.randomUUID();
	const targetEffects = playCard(game, RoleEnum.state, 'state-action-healthcare-program-1');
	await logAction(room.sessionId, {
		type: 'state:playCard',
		role: RoleEnum.state,
		label: 'Played HEALTHCARE PROGRAM',
		payload: {
			playId: targetPlayId,
			cardId: 'state-action-healthcare-program-1',
			effects: targetEffects,
		},
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: targetPlayId,
		role: RoleEnum.state,
		effects: targetEffects,
		label: 'Resolved target class effect',
		find: effect => effect.note?.includes('target needs') || false,
		resolution: { type: 'target-role', role: RoleEnum.workingClass },
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: targetPlayId,
		role: RoleEnum.state,
		effects: targetEffects,
		label: 'Resolved legitimacy class effect',
		find: effect => effect.note?.includes('legitimacy choice') || false,
		resolution: { type: 'target-role', role: RoleEnum.workingClass },
	});
	await publish(game);

	receiveBenefits(game, RoleEnum.workingClass);
	await logAction(room.sessionId, {
		type: 'workingClass:receiveBenefits',
		role: RoleEnum.workingClass,
		label: 'Received Healthcare Program benefits',
	});
	await publish(game);

	const storagePlayId = crypto.randomUUID();
	const storageEffects = playCard(game, RoleEnum.middleClass, 'middle-class-action-growing-business-1');
	await logAction(room.sessionId, {
		type: 'middleClass:playCard',
		role: RoleEnum.middleClass,
		label: 'Played GROWING BUSINESS',
		payload: {
			playId: storagePlayId,
			cardId: 'middle-class-action-growing-business-1',
			effects: storageEffects,
		},
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: storagePlayId,
		role: RoleEnum.middleClass,
		effects: storageEffects,
		label: 'Resolved storage effect',
		find: effect => effect.note?.includes('storage choice') || false,
		resolution: { type: 'storage-resource', resource: 'food' },
	});
	await publish(game);

	const companyPlayId = crypto.randomUUID();
	const companyEffects = playCard(game, RoleEnum.middleClass, 'middle-class-action-public-sector-overtime-1');
	await logAction(room.sessionId, {
		type: 'middleClass:playCard',
		role: RoleEnum.middleClass,
		label: 'Played PUBLIC SECTOR OVERTIME',
		payload: {
			playId: companyPlayId,
			cardId: 'middle-class-action-public-sector-overtime-1',
			effects: companyEffects,
		},
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: companyPlayId,
		role: RoleEnum.middleClass,
		effects: companyEffects,
		label: 'Resolved company effect',
		find: effect => effect.note?.includes('company choice') || false,
		resolution: { type: 'company', companyId: 's-university-hospital-1' },
	});
	await publish(game);

	const wagePlayId = crypto.randomUUID();
	const wageEffects = playCard(game, RoleEnum.capitalist, 'capitalist-class-action-competitive-wages-1');
	await logAction(room.sessionId, {
		type: 'capitalist:playCard',
		role: RoleEnum.capitalist,
		label: 'Played COMPETITIVE WAGES',
		payload: {
			playId: wagePlayId,
			cardId: 'capitalist-class-action-competitive-wages-1',
			effects: wageEffects,
		},
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: wagePlayId,
		role: RoleEnum.capitalist,
		effects: wageEffects,
		label: 'Resolved wage company effect',
		find: effect => effect.note?.includes('company choice') || false,
		resolution: { type: 'company', companyId: 'c-supermarket-2' },
	});
	await publish(game);

	game.data.roles.middleClass.data.resources.luxury.add(3);
	const resourcePlayId = crypto.randomUUID();
	const resourceEffects = playCard(game, RoleEnum.workingClass, 'working-class-action-supplemental-income-program-1');
	await logAction(room.sessionId, {
		type: 'workingClass:playCard',
		role: RoleEnum.workingClass,
		label: 'Played SUPPLEMENTAL INCOME PROGRAM',
		payload: {
			playId: resourcePlayId,
			cardId: 'working-class-action-supplemental-income-program-1',
			effects: resourceEffects,
		},
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: resourcePlayId,
		role: RoleEnum.workingClass,
		effects: resourceEffects,
		label: 'Resolved resource effect',
		find: effect => effect.note?.includes('resource choice') || false,
		resolution: { type: 'resource', resource: 'luxury', amount: 2, source: RoleEnum.middleClass },
	});
	await publish(game);

	const buildCompanyId = game.data.roles.middleClass.data.companyMarket[0];
	const buildPlayId = crypto.randomUUID();
	const buildEffects = playCard(game, RoleEnum.middleClass, 'middle-class-action-small-business-grant-1');
	await logAction(room.sessionId, {
		type: 'middleClass:playCard',
		role: RoleEnum.middleClass,
		label: 'Played SMALL BUSINESS GRANT',
		payload: {
			playId: buildPlayId,
			cardId: 'middle-class-action-small-business-grant-1',
			effects: buildEffects,
		},
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: buildPlayId,
		role: RoleEnum.middleClass,
		effects: buildEffects,
		label: 'Resolved company build effect',
		find: effect => effect.note?.includes('company choice') || false,
		resolution: { type: 'company', companyId: buildCompanyId },
	});
	await publish(game);

	const sellCompany = game.data.roles.capitalist.data.companies[0];
	sellCompany.workers = [];
	const sellPlayId = crypto.randomUUID();
	const sellEffects = playCard(game, RoleEnum.capitalist, 'capitalist-class-action-exit-strategy-1');
	await logAction(room.sessionId, {
		type: 'capitalist:playCard',
		role: RoleEnum.capitalist,
		label: 'Played EXIT STRATEGY',
		payload: {
			playId: sellPlayId,
			cardId: 'capitalist-class-action-exit-strategy-1',
			effects: sellEffects,
		},
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: sellPlayId,
		role: RoleEnum.capitalist,
		effects: sellEffects,
		label: 'Resolved company sell effect',
		find: effect => effect.note?.includes('company choice') || false,
		resolution: { type: 'company', companyId: sellCompany.id },
	});
	await publish(game);

	game.data.roles.state.data.companies.pop();
	const transferCompany = game.data.roles.capitalist.data.companies[0];
	const transferPlayId = crypto.randomUUID();
	const transferEffects = playCard(game, RoleEnum.state, 'state-action-nationalization-1');
	await logAction(room.sessionId, {
		type: 'state:playCard',
		role: RoleEnum.state,
		label: 'Played NATIONALIZATION',
		payload: {
			playId: transferPlayId,
			cardId: 'state-action-nationalization-1',
			effects: transferEffects,
		},
	});
	await publish(game);

	await resolveFirstPendingEffect(game, room.sessionId, {
		playId: transferPlayId,
		role: RoleEnum.state,
		effects: transferEffects,
		label: 'Resolved company transfer effect',
		find: effect => effect.note?.includes('company choice') || false,
		resolution: { type: 'company', companyId: transferCompany.id },
	});
	await publish(game);

	const votePlayId = crypto.randomUUID();
	const voteEffects = playCard(game, RoleEnum.workingClass, 'working-class-action-fake-news-1');
	await logAction(room.sessionId, {
		type: 'workingClass:playCard',
		role: RoleEnum.workingClass,
		label: 'Played FAKE NEWS',
		payload: {
			playId: votePlayId,
			cardId: 'working-class-action-fake-news-1',
			effects: voteEffects,
		},
	});
	await publish(game);

	game.data.currentRoleName = RoleEnum.workingClass;
	await publish(game);

	room = await getRoom(roomId);
	verifyRoom(room);
	console.log(
		[
			`memory playtest ok`,
			`room=${room.id}`,
			`revision=${room.revision}`,
			`actions=${room.session.actions.length}`,
			`turn=${room.gameSnapshot?.turn}`,
			`current=${room.gameSnapshot?.currentRoleName}`,
		].join(' '),
	);
}

function createGame(count: number) {
	const players = [
		{ name: 'Working Class', role: RoleEnum.workingClass },
		{ name: 'Middle Class', role: RoleEnum.middleClass },
		{ name: 'Capitalist Class', role: RoleEnum.capitalist },
		{ name: 'State', role: RoleEnum.state },
	].slice(0, count);
	const game = new Game({ players });
	game.setupBoard();
	game.setupRound();
	game.data.turn = 1;
	game.data.currentRoleName = game.activeRoleNames[0] ?? null;
	return game;
}

function playCard(game: Game, role: RoleName, cardId: ActionCard['id']) {
	game.data.currentRoleName = role;
	const roleData = game.data.roles[role].data;
	ensureCardInHand(game, role, cardId);
	const card = actionCardsByRole[role].find(item => item.id === cardId);
	if (!card) throw new Error(`Unknown card: ${cardId}`);
	roleData.actionHand = roleData.actionHand.filter(id => id !== cardId);
	roleData.actionDiscard.push(cardId);
	roleData.usedActions.push('basic');
	return applyCardEffects(game, role, card);
}

function ensureCardInHand(game: Game, role: RoleName, cardId: ActionCard['id']) {
	const roleData = game.data.roles[role].data;
	if (roleData.actionHand.includes(cardId)) return;
	const deck = roleData.actionDeck;
	if (deck.seek(cardId, { safe: true })) deck.drawById(cardId);
	roleData.actionHand = [cardId, ...roleData.actionHand.filter(id => id !== cardId)].slice(0, 7);
}

function pendingPolicyEffect(effect: AppliedCardEffect) {
	if (effect.applied || effect.effect.type !== 'policy') return null;
	if (!effect.note?.includes('policy choice')) return null;
	return effect.effect;
}

function pendingChoiceEffect(effect: AppliedCardEffect) {
	if (effect.applied || effect.effect.type !== 'choice') return null;
	if (!effect.note?.includes('choice needs')) return null;
	return effect.effect;
}

async function resolveFirstPendingEffect(
	game: Game,
	sessionId: string,
	input: {
		playId: string;
		role: RoleName;
		effects: AppliedCardEffect[];
		label: string;
		find: (effect: AppliedCardEffect) => boolean;
		resolution: CardEffectResolution;
	},
) {
	const effectIndex = input.effects.findIndex(input.find);
	if (effectIndex === -1) throw new Error(`Expected pending effect for ${input.label}`);
	const effects = resolvePendingCardEffect(game, input.role, input.effects[effectIndex].effect, input.resolution);
	await logAction(sessionId, {
		type: `${input.role}:resolveCardEffect`,
		role: input.role,
		label: input.label,
		payload: {
			playId: input.playId,
			effectIndex,
			resolution: input.resolution,
			effects,
		},
	});
	return effects;
}

function choosePolicyResolution(
	game: Game,
	effect: Extract<ActionCard['stateEffects'][number], { type: 'policy' }>,
): CardEffectResolution {
	const policy = effect.policy ?? PolicyEnum.immigration;
	const values = policyValuesForEffect(game, effect, policy);
	if (!values.length) throw new Error(`No legal policy values for ${policy}`);
	return { type: 'policy', policy, value: values[0] };
}

function policyValuesForEffect(
	game: Game,
	effect: Extract<ActionCard['stateEffects'][number], { type: 'policy' }>,
	policy: PolicyName,
) {
	if (effect.action === 'propose' && game.data.board.policyProposals[policy]) return [];
	const current = game.data.board.policies[policy];
	const values =
		effect.placement === 'any-section'
			? ([0, 1, 2] as PolicyValue[])
			: ([current - 1, current + 1].filter(item => item >= 0 && item <= 2) as PolicyValue[]);
	return values.filter(value => value !== current);
}

function passMain(game: Game, role: RoleName) {
	game.data.currentRoleName = role;
	game.runActionNow(`${role}:pass` as any);
	const roleData = game.data.roles[role].data;
	roleData.usedActions.push('basic');
	return discardActionCard(game, role);
}

function skipFree(game: Game, role: RoleName) {
	game.data.currentRoleName = role;
	game.runActionNow(`${role}:skip` as any);
	game.data.roles[role].data.usedActions.push('free');
}

function receiveBenefits(game: Game, role: Exclude<RoleName, typeof RoleEnum.state>) {
	game.data.currentRoleName = role;
	game.runActionNow(`${role}:receiveBenefits` as any);
	game.data.roles[role].data.usedActions.push('free');
}

function finishRole(game: Game, role: RoleName) {
	if (!game.data.roles[role].data.usedActions.includes('basic')) game.data.roles[role].data.usedActions.push('basic');
	if (!game.data.roles[role].data.usedActions.includes('free')) game.data.roles[role].data.usedActions.push('free');
	const activeRoles = game.activeRoleNames;
	const index = activeRoles.indexOf(role);
	if (index < activeRoles.length - 1) {
		game.data.currentRoleName = activeRoles[index + 1];
		return;
	}
	for (const roleData of Object.values(game.data.roles)) roleData.data.usedActions = [];
	game.data.phase = GamePhaseEnum.action;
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
	if (room.revision < 6) throw new Error(`Expected at least 6 room revisions, got ${room.revision}`);
	if (!room.session.actions.some(action => action.type === 'workingClass:resolveCardEffect')) {
		throw new Error('Missing resolved card effect action');
	}
	if (!room.session.actions.some(action => action.label === 'Resolved choice effect')) {
		throw new Error('Missing resolved choice effect action');
	}
	if (!room.session.actions.some(action => action.label === 'Played FAKE NEWS')) {
		throw new Error('Missing automated vote reveal action');
	}
	for (const label of [
		'Resolved target class effect',
		'Resolved legitimacy class effect',
		'Resolved storage effect',
		'Resolved company effect',
		'Resolved worker type effect',
		'Resolved worker assignment effect',
		'Resolved wage company effect',
		'Resolved resource effect',
		'Received Healthcare Program benefits',
		'Resolved company build effect',
		'Resolved company sell effect',
		'Resolved company transfer effect',
	]) {
		if (!room.session.actions.some(action => action.label === label)) throw new Error(`Missing ${label}`);
	}
	const proposal = room.gameSnapshot.board.policyProposals.immigration;
	const expectedImmigrationProposal = room.playerCount === 4 ? 0 : 1;
	if (proposal?.role !== RoleEnum.workingClass || proposal.value !== expectedImmigrationProposal) {
		throw new Error('Expected Working Class immigration proposal');
	}
	if (room.gameSnapshot.roles.workingClass.data.score < 5) {
		throw new Error('Expected Working Class to score the resolved choice reward');
	}
	if (room.gameSnapshot.roles.workingClass.data.resources.healthcare.value < 3) {
		throw new Error('Expected Working Class to receive Healthcare Program resources');
	}
	if (room.gameSnapshot.roles.state.data.benefits.workingClass.length) {
		throw new Error('Expected Working Class State benefits to be cleared after receiving them');
	}
	if (room.gameSnapshot.roles.state.data.score < 1) {
		throw new Error('Expected State to score for provided benefits');
	}
	if (room.gameSnapshot.roles.state.data.legitimacy.workingClass <= 2) {
		throw new Error('Expected State legitimacy to increase for Working Class');
	}
	if (!room.gameSnapshot.roles.middleClass.data.storage.food) {
		throw new Error('Expected Middle Class food storage from Growing Business');
	}
	const hydrated = createGameFromSnapshot(room.gameSnapshot);
	const convenienceStore = hydrated.data.roles.middleClass.data.companies.find(
		company => company.id === 'm-convenience-store-1',
	);
	const assignedWorker = hydrated.data.roles.workingClass.data.workers.find(
		worker => worker.company === 'm-convenience-store-1',
	);
	if (!convenienceStore?.workers.includes(assignedWorker?.id ?? -1)) {
		throw new Error('Expected Specialization worker assigned to the Middle Class convenience store');
	}
	if (hydrated.data.roles.capitalist.company('c-supermarket-2').wages !== 'l3') {
		throw new Error('Expected Competitive Wages to set the Supermarket to L3');
	}
	if (hydrated.data.roles.workingClass.data.resources.luxury.value < 2) {
		throw new Error('Expected Working Class to receive resolved resource choice luxury');
	}
	const buildAction = room.session.actions.find(action => action.label === 'Resolved company build effect');
	const builtCompanyId = (buildAction?.payload as { resolution?: { companyId?: unknown } } | undefined)?.resolution
		?.companyId;
	if (
		typeof builtCompanyId !== 'string' ||
		!hydrated.data.roles.middleClass.data.companies.some(company => company.id === builtCompanyId)
	) {
		throw new Error('Expected Middle Class to build the selected market company');
	}
	if (!hydrated.data.roles.state.data.companies.some(company => company.id.startsWith('c-'))) {
		throw new Error('Expected State to receive a transferred Capitalist company');
	}
	if (hydrated.data.board.revealedVotingCubes.length) {
		throw new Error('Expected automated vote effects to return revealed voting cubes');
	}
	if (hydrated.data.turn !== 2 || hydrated.data.currentRoleName !== RoleEnum.workingClass) {
		throw new Error(`Expected turn 2 Working Class, got turn ${hydrated.data.turn} ${hydrated.data.currentRoleName}`);
	}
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
