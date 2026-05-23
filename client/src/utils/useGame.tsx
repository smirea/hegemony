import React, { useContext, useEffect, useMemo, useState } from 'react';
import { subscribe } from 'valtio/vanilla';
import Game, { type CoverNeedsInput, type EventPenaltyTargets, type ImfPriceAdjustments } from 'shared/logic/Game';
import {
	applyCardEffects,
	isCardRequirementMet,
	resolvePendingCardEffect,
	type AppliedCardEffect,
	type CardEffectResolution,
} from 'shared/logic/cardEffects';
import { createGameFromSnapshot, serializeGame } from 'shared/logic/gameSnapshot';
import {
	GamePhaseEnum,
	PolicyEnum,
	ResourceEnum,
	RoleEnum,
	type Company,
	type CompanyWorkerType,
	type GamePhase,
	type Resource,
	type RoleName,
	type RoleNameNoWorkingClass,
} from 'shared/logic/types';
import { type ActionEventName, type PlayerInput } from 'shared/logic/types.generated';
import { actionCardsByRole, type ActionCard } from 'shared/logic/cards/actionCards';
import businessDealCards from 'shared/logic/cards/businessDealCards';
import foreignMarketCards from 'shared/logic/cards/foreignMarketCards';

import {
	createActionSession,
	getRoom,
	joinRoom,
	logSessionAction,
	updateRoomState,
	type GameRoom,
	type LoggedAction,
} from './api';

type TurnActionInput<T extends ActionEventName> = T extends keyof PlayerInput ? PlayerInput[T] : never;
type DemonstrationAllocation = Partial<Record<RoleNameNoWorkingClass, number>>;
type MarketRefreshRole = typeof RoleEnum.middleClass | typeof RoleEnum.capitalist;

interface ManualAdjustment {
	role: RoleName;
	resource?: Resource;
	score?: number;
	amount: number;
}

interface RoomConnectionInput {
	roomId: string;
	playerId: string;
	playerName: string;
	selectedRole: RoleName | null;
}

export interface PhaseEventChip {
	label: string;
	value: string;
	tone?: 'good' | 'bad' | 'neutral';
}

export interface PhaseEvent {
	id: number;
	round: number;
	phase: GamePhase;
	role?: RoleName;
	title: string;
	detail: string;
	chips?: PhaseEventChip[];
}

type PhaseEventDraft = Omit<PhaseEvent, 'id'>;

interface GameController {
	game: Game;
	playerCount: number;
	sessionId: string | null;
	room: GameRoom | null;
	actionLog: LoggedAction[];
	apiError: string | null;
	version: number;
	phaseEvents: PhaseEvent[];
	phaseReviewOpen: boolean;
	resetGame: (playerCount: number) => void;
	connectRoom: (input: RoomConnectionInput) => void;
	showPhaseReview: () => void;
	dismissPhaseReview: () => void;
	performTurnAction: <T extends ActionEventName>(
		type: T,
		input?: TurnActionInput<T>,
		label?: string,
		payload?: unknown,
	) => void;
	playCard: (cardId: ActionCard['id']) => void;
	performEventAction: (cardId: string) => void;
	resolveCardEffect: (
		playId: string,
		effectIndex: number,
		resolution: CardEffectResolution,
		sourceGroupId?: string,
	) => void;
	manualAdjust: (adjustment: ManualAdjustment) => void;
	chooseMiddleClassSetupWorker: (type: CompanyWorkerType) => void;
	refreshCompanyMarket: (role: MarketRefreshRole, discardIds: Company['id'][]) => void;
	finishCurrentRole: () => void;
	autoPlayFullGame: () => void;
	beginProduction: (demonstrationAllocation?: DemonstrationAllocation) => void;
	runProduction: (demonstrationAllocation?: DemonstrationAllocation) => void;
	resolveCoverNeeds: (coverNeedsInput?: CoverNeedsInput) => void;
	resolveImfPriceAdjustments: (adjustments?: ImfPriceAdjustments) => void;
	resolveElections: (input: PlayerInput['game:electionsCarryOut']) => void;
	runScoring: (eventPenaltyTargets?: EventPenaltyTargets) => void;
}

const GameContext = React.createContext<GameController>(null as any);

function playersFor(count: number) {
	const players = [
		{ name: 'Working Class', role: RoleEnum.workingClass },
		{ name: 'Middle Class', role: RoleEnum.middleClass },
		{ name: 'Capitalist Class', role: RoleEnum.capitalist },
		{ name: 'State', role: RoleEnum.state },
	] satisfies Array<{ name: string; role: RoleName }>;
	return count === 2 ? [players[0], players[2]] : players.slice(0, count);
}

function createGame(playerCount: number) {
	const game = new Game({ players: playersFor(playerCount) });
	game.setupBoard();
	game.setupRound();
	game.data.turn = 1;
	game.data.currentRoleName = game.activeRoleNames[0] ?? null;
	return game;
}

function actionLabel(type: string) {
	const [, action] = type.split(':');
	return action
		.replace(/([A-Z])/g, ' $1')
		.replace(/^./, c => c.toUpperCase())
		.trim();
}

function requirementsMet(game: Game, card: ActionCard) {
	const roleName = game.data.currentRoleName;
	if (!roleName) return false;
	return (card.requirements ?? []).every(requirement => isCardRequirementMet(game, roleName, requirement));
}

function createPlayId() {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function cardPlayPayload(payload: unknown): { playId?: string; effects?: AppliedCardEffect[] } | null {
	if (!payload || typeof payload !== 'object') return null;
	const item = payload as { playId?: unknown; effects?: unknown };
	if (!Array.isArray(item.effects)) return null;
	return {
		playId: typeof item.playId === 'string' ? item.playId : undefined,
		effects: item.effects.filter(isAppliedCardEffect),
	};
}

function isCardEffectStartAction(type: string) {
	return type.endsWith(':playCard') || type === 'state:eventAction';
}

function isCardEffectAction(type: string) {
	return isCardEffectStartAction(type) || type.endsWith(':resolveCardEffect');
}

function cardEffectGroupId(payload: unknown) {
	if (!payload || typeof payload !== 'object') return null;
	const item = payload as { effectGroupId?: unknown; playId?: unknown };
	if (typeof item.effectGroupId === 'string') return item.effectGroupId;
	if (typeof item.playId === 'string') return item.playId;
	return null;
}

function isAppliedCardEffect(effect: unknown): effect is AppliedCardEffect {
	if (!effect || typeof effect !== 'object') return false;
	const item = effect as Partial<AppliedCardEffect>;
	return (
		typeof item.type === 'string' &&
		typeof item.amount === 'number' &&
		typeof item.applied === 'boolean' &&
		!!item.effect &&
		typeof item.effect === 'object'
	);
}

function useGameControllerValue(): GameController {
	const [playerCount, setPlayerCount] = useState(3);
	const [game, setGame] = useState(() => createGame(3));
	const [version, setVersion] = useState(0);
	const [sessionId, setSessionId] = useState<string | null>(null);
	const [room, setRoom] = useState<GameRoom | null>(null);
	const [actionLog, setActionLog] = useState<LoggedAction[]>([]);
	const [apiError, setApiError] = useState<string | null>(null);
	const [phaseEvents, setPhaseEvents] = useState<PhaseEvent[]>([]);
	const [phaseReviewOpen, setPhaseReviewOpen] = useState(false);
	const optimisticLogId = React.useRef(0);
	const phaseEventId = React.useRef(0);
	const pendingLogs = React.useRef<LoggedAction[]>([]);
	const logQueue = React.useRef(Promise.resolve());
	const gameRef = React.useRef(game);
	const phaseEventsRef = React.useRef<PhaseEvent[]>([]);
	const roomRef = React.useRef<{ roomId: string; playerId: string } | null>(null);
	const roomRevisionRef = React.useRef<{ roomId: string | null; revision: number }>({ roomId: null, revision: 0 });

	useEffect(() => {
		gameRef.current = game;
		return subscribe(game.data, () => setVersion(v => v + 1));
	}, [game]);

	useEffect(() => {
		phaseEventsRef.current = phaseEvents;
	}, [phaseEvents]);

	const sendLog = React.useCallback((targetSessionId: string, optimistic: LoggedAction) => {
		const action = {
			role: optimistic.role,
			type: optimistic.type,
			label: optimistic.label,
			payload: optimistic.payload,
		};
		logQueue.current = logQueue.current
			.catch(() => undefined)
			.then(() => logSessionAction(targetSessionId, action))
			.then(saved => {
				setActionLog(log => log.map(entry => (entry.id === optimistic.id ? saved : entry)));
				setApiError(null);
			})
			.catch(error => {
				setApiError(error instanceof Error ? error.message : String(error));
			});
	}, []);

	const applyRoom = React.useCallback((nextRoom: GameRoom) => {
		const target = roomRef.current;
		if (target && nextRoom.id !== target.roomId) return;
		setRoom(nextRoom);
		setSessionId(nextRoom.sessionId);
		setActionLog(nextRoom.session?.actions ?? []);
		if (Array.isArray(nextRoom.phaseEvents)) {
			const nextPhaseEvents = nextRoom.phaseEvents as PhaseEvent[];
			phaseEventsRef.current = nextPhaseEvents;
			setPhaseEvents(nextPhaseEvents);
		}
		const tracked = roomRevisionRef.current;
		const isDifferentRoom = tracked.roomId !== nextRoom.id;
		const isNewRevision = isDifferentRoom || nextRoom.revision > tracked.revision;
		if (isNewRevision) roomRevisionRef.current = { roomId: nextRoom.id, revision: nextRoom.revision };
		if (isNewRevision && nextRoom.gameSnapshot && nextRoom.updatedBy !== target?.playerId) {
			const nextGame = createGameFromSnapshot(nextRoom.gameSnapshot);
			gameRef.current = nextGame;
			setPlayerCount(nextRoom.playerCount);
			setGame(nextGame);
			setVersion(v => v + 1);
		}
		setApiError(null);
	}, []);

	const publishRoomState = React.useCallback(
		(
			targetGame = gameRef.current,
			targetPhaseEvents = phaseEventsRef.current,
			options: { resetSession?: boolean } = {},
		) => {
			const target = roomRef.current;
			if (!target) return;
			updateRoomState({
				roomId: target.roomId,
				playerId: target.playerId,
				gameSnapshot: serializeGame(targetGame),
				phaseEvents: targetPhaseEvents,
				resetSession: options.resetSession,
			})
				.then(applyRoom)
				.catch(error => {
					setApiError(error instanceof Error ? error.message : String(error));
				});
		},
		[applyRoom],
	);

	useEffect(() => {
		let cancelled = false;
		if (roomRef.current) return;
		createActionSession(playerCount)
			.then(session => {
				if (cancelled) return;
				setSessionId(session.id);
				setActionLog(log => (log.length ? log : session.actions));
				setApiError(null);
				const pending = pendingLogs.current.splice(0);
				for (const action of pending) sendLog(session.id, action);
			})
			.catch(error => {
				if (cancelled) return;
				setApiError(error instanceof Error ? error.message : String(error));
			});
		return () => {
			cancelled = true;
		};
	}, [playerCount, sendLog]);

	const connectRoom = React.useCallback(
		(input: RoomConnectionInput) => {
			roomRef.current = {
				roomId: input.roomId,
				playerId: input.playerId,
			};
			joinRoom({
				roomId: input.roomId,
				playerId: input.playerId,
				playerName: input.playerName,
				role: input.selectedRole,
				playerCount,
			})
				.then(nextRoom => {
					applyRoom(nextRoom);
					if (!nextRoom.gameSnapshot) publishRoomState();
				})
				.catch(error => {
					setApiError(error instanceof Error ? error.message : String(error));
				});
		},
		[applyRoom, playerCount, publishRoomState],
	);

	useEffect(() => {
		if (!room) return;
		const interval = window.setInterval(() => {
			const target = roomRef.current;
			if (!target) return;
			getRoom(target.roomId)
				.then(applyRoom)
				.catch(error => {
					setApiError(error instanceof Error ? error.message : String(error));
				});
		}, 1200);
		return () => window.clearInterval(interval);
	}, [applyRoom, room?.id]);

	const appendLog = React.useCallback(
		(action: Omit<LoggedAction, 'id' | 'at'>) => {
			const optimistic: LoggedAction = {
				id: --optimisticLogId.current,
				at: new Date().toISOString(),
				...action,
			};
			setActionLog(log => [...log, optimistic]);
			if (!sessionId) {
				pendingLogs.current.push(optimistic);
				return;
			}
			sendLog(sessionId, optimistic);
		},
		[sendLog, sessionId],
	);

	const appendPhaseEvents = React.useCallback((events: PhaseEventDraft[]) => {
		if (!events.length) return;
		const next = events.map(event => ({ ...event, id: ++phaseEventId.current }));
		const nextEvents = [...phaseEventsRef.current, ...next].slice(-72);
		phaseEventsRef.current = nextEvents;
		setPhaseEvents(nextEvents);
		setPhaseReviewOpen(true);
	}, []);

	const resetGame = React.useCallback(
		(nextPlayerCount: number) => {
			const nextGame = createGame(nextPlayerCount);
			setPlayerCount(nextPlayerCount);
			gameRef.current = nextGame;
			setGame(nextGame);
			setActionLog([]);
			phaseEventsRef.current = [];
			setPhaseEvents([]);
			setPhaseReviewOpen(false);
			optimisticLogId.current = 0;
			phaseEventId.current = 0;
			pendingLogs.current = [];
			logQueue.current = Promise.resolve();
			setApiError(null);
			publishRoomState(nextGame, [], { resetSession: true });
		},
		[publishRoomState],
	);

	const showPhaseReview = React.useCallback(() => setPhaseReviewOpen(true), []);
	const dismissPhaseReview = React.useCallback(() => setPhaseReviewOpen(false), []);

	const startNextTurn = React.useCallback(() => {
		for (const role of Object.values(game.data.roles)) role.data.usedActions = [];
		game.data.phase = GamePhaseEnum.action;
		game.data.currentRoleName = game.activeRoleNames[0] ?? null;
		game.data.turn += 1;
	}, [game]);

	const runScoring = React.useCallback(
		(eventPenaltyTargets?: EventPenaltyTargets) => {
			if (game.getPendingEventPenaltyChoices().length && !eventPenaltyTargets) {
				game.data.phase = GamePhaseEnum.scoring;
				game.data.currentRoleName = null;
				appendLog({ type: 'game:eventPenaltiesStart', label: 'Scoring: resolve event penalties' });
				setVersion(v => v + 1);
				publishRoomState();
				return;
			}
			const beforeScoring = collectGameSnapshot(game);
			game.data.phase = GamePhaseEnum.scoring;
			game.scoreRound({ eventPenaltyTargets });
			const scoringEvents = createDeltaPhaseEvents(
				game,
				beforeScoring,
				GamePhaseEnum.scoring,
				'Scoring phase',
				'Round scoring, prosperity, wealth, legitimacy, and cleanup effects resolved.',
			);
			appendLog({ type: 'game:scoringStart', label: 'Scoring phase' });
			game.cleanupRound();
			if (game.data.round >= 5) {
				const beforeFinal = collectGameSnapshot(game);
				game.finalizeGame();
				appendPhaseEvents([
					...scoringEvents,
					...createDeltaPhaseEvents(
						game,
						beforeFinal,
						GamePhaseEnum.finished,
						'Endgame scoring',
						'Loan penalties, final policy scoring, stored goods, and tie breakers resolved.',
					),
					createFinishedEvent(game),
				]);
				appendLog({ type: 'game:end', label: 'Game end' });
				setVersion(v => v + 1);
				publishRoomState();
				return;
			}
			const beforePreparation = collectGameSnapshot(game);
			game.setupRound();
			game.data.turn = 1;
			game.data.phase = GamePhaseEnum.action;
			game.data.currentRoleName = game.activeRoleNames[0] ?? null;
			for (const role of Object.values(game.data.roles)) role.data.usedActions = [];
			appendPhaseEvents([...scoringEvents, ...createPreparationEvents(game, beforePreparation)]);
			appendLog({ type: 'game:roundStart', label: `Round ${game.data.round} start` });
			setVersion(v => v + 1);
			publishRoomState();
		},
		[appendLog, appendPhaseEvents, game, publishRoomState],
	);

	const finishProductionTaxes = React.useCallback(
		(beforeProduction: GameSnapshot) => {
			game.data.productionStep = 'payTaxes';
			game.payTaxes();
			appendLog({ type: 'game:productionPayTaxes', label: 'Production: taxes and IMF check' });
			game.data.productionStep = null;
			game.data.phase = GamePhaseEnum.elections;
			appendPhaseEvents(
				createDeltaPhaseEvents(
					game,
					beforeProduction,
					GamePhaseEnum.production,
					'Production phase',
					'Produced goods and services, paid wages, covered needs, checked IMF pressure, and paid taxes.',
				),
			);
			if (Object.keys(game.data.board.policyProposals).length === 0) runScoring();
			else game.refillVotingBag();
			setVersion(v => v + 1);
			publishRoomState();
		},
		[appendLog, appendPhaseEvents, game, publishRoomState, runScoring],
	);

	const finishProduction = React.useCallback(
		(
			beforeProduction: GameSnapshot,
			coverNeedsInput?: CoverNeedsInput,
			options: { autoResolveImfPrices?: boolean } = {},
		) => {
			game.coverNeeds(coverNeedsInput);
			appendLog({
				type: 'game:productionCoverNeeds',
				label: 'Production: cover needs',
				payload: coverNeedsInput ? { allocations: coverNeedsInput } : undefined,
			});
			game.data.productionStep = 'checkImf';
			const imfResult = game.checkImf();
			if (imfResult?.intervened) {
				appendLog({
					type: 'game:productionCheckImf',
					label: 'IMF intervention',
					payload: {
						changedPolicies: imfResult.changedPolicies,
						priceAdjustment: imfResult.priceAdjustment,
					},
				});
			}
			if (game.data.pendingImfPriceAdjustment) {
				if (!options.autoResolveImfPrices) {
					game.data.productionStep = 'imfPrices';
					setVersion(v => v + 1);
					publishRoomState();
					return;
				}
				game.resolveImfPriceAdjustments();
				appendLog({ type: 'game:productionImfPrices', label: 'Keep IMF price levels' });
			}
			finishProductionTaxes(beforeProduction);
		},
		[appendLog, finishProductionTaxes, game, publishRoomState],
	);

	const resolveImfPriceAdjustments = React.useCallback(
		(adjustments?: ImfPriceAdjustments) => {
			if (game.data.phase !== GamePhaseEnum.production || game.data.productionStep !== 'imfPrices') return;
			const beforeProduction = collectGameSnapshot(game);
			game.resolveImfPriceAdjustments(adjustments);
			appendLog({
				type: 'game:productionImfPrices',
				label: 'Resolve IMF price levels',
				payload: adjustments ? { adjustments } : undefined,
			});
			finishProductionTaxes(beforeProduction);
		},
		[appendLog, finishProductionTaxes, game],
	);

	const beginProduction = React.useCallback(
		(demonstrationAllocation?: DemonstrationAllocation) => {
			const resolvedDemonstration = game.data.roles.workingClass.data.demonstration
				? (demonstrationAllocation ?? game.getDefaultDemonstrationPenalty())
				: null;
			game.data.phase = GamePhaseEnum.production;
			game.data.currentRoleName = null;
			game.data.productionStep = 'produceGoods';
			if (resolvedDemonstration) {
				game.resolveDemonstrationPenalty(resolvedDemonstration);
				appendLog({
					type: 'workingClass:resolveDemonstration',
					role: RoleEnum.workingClass,
					label: 'Resolve demonstration',
					payload: { allocation: resolvedDemonstration },
				});
			}
			game.produceGoodsAndServices();
			game.data.productionStep = 'coverNeeds';
			appendLog({ type: 'game:productionProduceGoods', label: 'Production: goods and wages' });
			setVersion(v => v + 1);
			publishRoomState();
		},
		[appendLog, game, publishRoomState],
	);

	const resolveCoverNeeds = React.useCallback(
		(coverNeedsInput?: CoverNeedsInput) => {
			if (game.data.phase !== GamePhaseEnum.production || game.data.productionStep !== 'coverNeeds') return;
			const beforeProduction = collectGameSnapshot(game);
			finishProduction(beforeProduction, coverNeedsInput);
		},
		[finishProduction, game],
	);

	const runProduction = React.useCallback(
		(demonstrationAllocation?: DemonstrationAllocation) => {
			const beforeProduction = collectGameSnapshot(game);
			const resolvedDemonstration = game.data.roles.workingClass.data.demonstration
				? (demonstrationAllocation ?? game.getDefaultDemonstrationPenalty())
				: null;
			game.data.phase = GamePhaseEnum.production;
			game.data.currentRoleName = null;
			if (resolvedDemonstration) {
				game.resolveDemonstrationPenalty(resolvedDemonstration);
				appendLog({
					type: 'workingClass:resolveDemonstration',
					role: RoleEnum.workingClass,
					label: 'Resolve demonstration',
					payload: { allocation: resolvedDemonstration },
				});
			}
			game.data.productionStep = 'produceGoods';
			game.produceGoodsAndServices();
			game.data.productionStep = 'coverNeeds';
			appendLog({ type: 'game:productionProduceGoods', label: 'Production: goods and wages' });
			finishProduction(beforeProduction, undefined, { autoResolveImfPrices: true });
		},
		[appendLog, finishProduction, game],
	);

	const finishCurrentRole = React.useCallback(() => {
		const currentRoleName = game.data.currentRoleName;
		if (!currentRoleName || game.data.phase !== GamePhaseEnum.action) return;

		const role = game.data.roles[currentRoleName];
		if (!role.data.usedActions.includes('basic')) role.data.usedActions.push('basic');
		if (!role.data.usedActions.includes('free')) role.data.usedActions.push('free');
		appendLog({ type: `${currentRoleName}:finish`, role: currentRoleName, label: 'Finish role' });

		const activeRoles = game.activeRoleNames;
		const index = activeRoles.indexOf(currentRoleName);
		if (index < activeRoles.length - 1) {
			game.data.currentRoleName = activeRoles[index + 1];
		} else if (game.data.turn >= 5) {
			if (game.data.roles.workingClass.data.demonstration) {
				game.data.phase = GamePhaseEnum.production;
				game.data.currentRoleName = null;
				game.data.productionStep = 'produceGoods';
				appendLog({ type: 'game:productionStart', label: 'Production: resolve demonstration' });
				setVersion(v => v + 1);
				publishRoomState();
				return;
			}
			beginProduction();
			return;
		} else {
			startNextTurn();
		}
		setVersion(v => v + 1);
		publishRoomState();
	}, [appendLog, beginProduction, game, publishRoomState, startNextTurn]);

	const performTurnAction = React.useCallback(
		<T extends ActionEventName>(type: T, input?: TurnActionInput<T>, label = actionLabel(type), payload?: unknown) => {
			const currentRoleName = game.data.currentRoleName;
			const roleName = game.getActionRole(type);
			const kind = game.getActionKind(type);
			if (!currentRoleName || !roleName || !kind) throw new Error(`Cannot perform ${type} right now`);
			if (roleName !== currentRoleName) throw new Error(`${actionLabel(type)} is not ${currentRoleName}'s action`);
			if (game.data.roles[currentRoleName].data.usedActions.includes(kind)) {
				throw new Error(`${currentRoleName} already used a ${kind} action this turn`);
			}
			game.runActionNow(type, input as any);
			const discardedCard = kind === 'basic' ? discardActionCard(game, currentRoleName) : null;
			game.data.roles[currentRoleName].data.usedActions.push(kind);
			appendLog({ type, role: currentRoleName, label, payload: { input: payload ?? input, discardedCard } });
			setVersion(v => v + 1);
			publishRoomState();
		},
		[appendLog, game, publishRoomState],
	);

	const playCard = React.useCallback(
		(cardId: ActionCard['id']) => {
			const currentRoleName = game.data.currentRoleName;
			if (!currentRoleName) return;
			const role = game.data.roles[currentRoleName];
			if (role.data.usedActions.includes('basic')) throw new Error(`${currentRoleName} already used a main action`);
			const card = actionCardsByRole[currentRoleName].find(item => item.id === cardId);
			if (!card) throw new Error(`Unknown card: ${cardId}`);
			if (!role.data.actionHand.includes(cardId)) throw new Error(`${card.name} is not in hand`);
			if (!requirementsMet(game, card)) throw new Error(`${card.name} requirements are not met`);

			role.data.actionHand = role.data.actionHand.filter(id => id !== cardId);
			role.data.actionDiscard.push(cardId);
			role.data.usedActions.push('basic');
			const playId = createPlayId();
			const effectResults = applyCardEffects(game, currentRoleName, card);
			appendLog({
				type: `${currentRoleName}:playCard`,
				role: currentRoleName,
				label: `Played ${card.name}`,
				payload: {
					playId,
					cardId,
					effects: effectResults,
				},
			});
			setVersion(v => v + 1);
			publishRoomState();
		},
		[appendLog, game, publishRoomState],
	);

	const performEventAction = React.useCallback(
		(cardId: string) => {
			const currentRoleName = game.data.currentRoleName;
			if (currentRoleName !== RoleEnum.state) throw new Error('Event Action is only available on the State turn');
			const role = game.data.roles.state;
			if (role.data.usedActions.includes('basic')) throw new Error('state already used a main action');
			if (!role.data.eventCards.includes(cardId)) throw new Error('Event is not on the board');
			const card = role.data.eventDeck.getOriginalCard(cardId);
			role.data.usedActions.push('basic');
			const playId = createPlayId();
			const effects = game.performStateEventAction(cardId);
			appendLog({
				type: 'state:eventAction',
				role: RoleEnum.state,
				label: `Event: ${card.name}`,
				payload: {
					playId,
					cardId,
					effects,
				},
			});
			setVersion(v => v + 1);
			publishRoomState();
		},
		[appendLog, game, publishRoomState],
	);

	const resolveCardEffect = React.useCallback(
		(playId: string, effectIndex: number, resolution: CardEffectResolution, sourceGroupId?: string) => {
			const source = actionLog.toReversed().find(action => {
				if (!isCardEffectAction(action.type)) return false;
				if (sourceGroupId) return cardEffectGroupId(action.payload) === sourceGroupId;
				return isCardEffectStartAction(action.type) && cardPlayPayload(action.payload)?.playId === playId;
			});
			if (!source?.role || !Object.values(RoleEnum).includes(source.role as RoleName)) {
				throw new Error('Played card effect was not found');
			}
			const payload = cardPlayPayload(source.payload);
			const pending = payload?.effects?.[effectIndex];
			if (!pending?.effect) throw new Error('Card effect was not found');
			if (pending.applied) throw new Error('Card effect is already automated');
			const roleName = source.role as RoleName;
			const effects = resolvePendingCardEffect(game, roleName, pending.effect, resolution);
			appendLog({
				type: `${roleName}:resolveCardEffect`,
				role: roleName,
				label: `Resolved ${pending.type} effect`,
				payload: {
					playId,
					sourceGroupId: sourceGroupId ?? playId,
					effectGroupId: createPlayId(),
					effectIndex,
					resolution,
					effects,
				},
			});
			setVersion(v => v + 1);
			publishRoomState();
		},
		[actionLog, appendLog, game, publishRoomState],
	);

	const manualAdjust = React.useCallback(
		(adjustment: ManualAdjustment) => {
			const role = game.data.roles[adjustment.role];
			if (adjustment.resource) {
				const resource = role.data.resources[adjustment.resource];
				if (adjustment.amount >= 0) resource.add(adjustment.amount);
				else
					resource.remove(Math.abs(adjustment.amount), {
						canTakeLoans: adjustment.resource === ResourceEnum.money,
					} as any);
			}
			if (adjustment.score) role.data.score += adjustment.score;
			appendLog({
				type: 'game:manualAdjust',
				role: adjustment.role,
				label: 'Manual adjustment',
				payload: adjustment,
			});
			setVersion(v => v + 1);
			publishRoomState();
		},
		[appendLog, game, publishRoomState],
	);

	const chooseMiddleClassSetupWorker = React.useCallback(
		(type: CompanyWorkerType) => {
			const worker = game.data.roles.middleClass.chooseSkilledWorker(type);
			appendLog({
				type: 'middleClass:chooseSetupWorker',
				role: RoleEnum.middleClass,
				label: `Choose ${type} setup worker`,
				payload: { workerId: worker.id, type },
			});
			setVersion(v => v + 1);
			publishRoomState();
		},
		[appendLog, game, publishRoomState],
	);

	const refreshCompanyMarket = React.useCallback(
		(roleName: MarketRefreshRole, discardIds: Company['id'][]) => {
			game.data.roles[roleName].refreshCompanyMarket(discardIds);
			appendLog({
				type: `${roleName}:refreshMarket`,
				role: roleName,
				label: discardIds.length ? `Refresh ${discardIds.length} market cards` : 'Keep market',
				payload: { discardIds },
			});
			setVersion(v => v + 1);
			publishRoomState();
		},
		[appendLog, game, publishRoomState],
	);

	const resolveElections = React.useCallback(
		(input: PlayerInput['game:electionsCarryOut']) => {
			game.resolveElections(input);
			appendLog({ type: 'game:electionsCarryOut', label: 'Resolve elections', payload: input });
			runScoring();
		},
		[appendLog, game, runScoring],
	);

	const autoPlayFullGame = React.useCallback(() => {
		try {
			let steps = 0;

			const autoScoring = () => {
				const beforeScoring = collectGameSnapshot(game);
				game.data.phase = GamePhaseEnum.scoring;
				game.scoreRound();
				const scoringEvents = createDeltaPhaseEvents(
					game,
					beforeScoring,
					GamePhaseEnum.scoring,
					'Scoring phase',
					'Round scoring, prosperity, wealth, legitimacy, and cleanup effects resolved.',
				);
				appendLog({ type: 'game:scoringStart', label: `Auto scoring round ${game.data.round}` });
				game.cleanupRound();
				if (game.data.round >= 5) {
					const beforeFinal = collectGameSnapshot(game);
					game.finalizeGame();
					appendPhaseEvents([
						...scoringEvents,
						...createDeltaPhaseEvents(
							game,
							beforeFinal,
							GamePhaseEnum.finished,
							'Endgame scoring',
							'Loan penalties, final policy scoring, stored goods, and tie breakers resolved.',
						),
						createFinishedEvent(game),
					]);
					appendLog({ type: 'game:end', label: 'Solo run complete' });
					return;
				}

				const beforePreparation = collectGameSnapshot(game);
				game.setupRound();
				game.data.turn = 1;
				game.data.phase = GamePhaseEnum.action;
				game.data.currentRoleName = game.activeRoleNames[0] ?? null;
				for (const role of Object.values(game.data.roles)) role.data.usedActions = [];
				appendPhaseEvents([...scoringEvents, ...createPreparationEvents(game, beforePreparation)]);
				appendLog({ type: 'game:roundStart', label: `Round ${game.data.round} start` });
			};

			const autoElections = () => {
				const proposals = Object.entries(game.data.board.policyProposals).filter(([, proposal]) => proposal);
				if (!proposals.length) {
					autoScoring();
					return;
				}

				game.refillVotingBag();
				const input = Object.fromEntries(
					proposals.map(([policy, proposal]) => [
						policy,
						{
							preferences: Object.fromEntries(game.activeRoleNames.map(role => [role, proposal!.role === role])),
							influence: {},
						},
					]),
				) as PlayerInput['game:electionsCarryOut'];
				game.resolveElections(input);
				appendLog({ type: 'game:electionsCarryOut', label: 'Auto resolve elections', payload: input });
				autoScoring();
			};

			const autoProduction = () => {
				const beforeProduction = collectGameSnapshot(game);
				const resolvedDemonstration = game.data.roles.workingClass.data.demonstration
					? game.getDefaultDemonstrationPenalty()
					: null;
				game.data.phase = GamePhaseEnum.production;
				game.data.currentRoleName = null;
				if (resolvedDemonstration) {
					game.resolveDemonstrationPenalty(resolvedDemonstration);
					appendLog({
						type: 'workingClass:resolveDemonstration',
						role: RoleEnum.workingClass,
						label: 'Auto resolve demonstration',
						payload: { allocation: resolvedDemonstration },
					});
				}
				game.data.productionStep = 'produceGoods';
				game.produceGoodsAndServices();
				game.data.productionStep = 'coverNeeds';
				appendLog({ type: 'game:productionProduceGoods', label: 'Auto production: goods and wages' });
				game.coverNeeds();
				game.data.productionStep = 'checkImf';
				appendLog({ type: 'game:productionCoverNeeds', label: 'Auto production: needs' });
				const imfResult = game.checkImf();
				if (imfResult?.intervened) {
					appendLog({
						type: 'game:productionCheckImf',
						label: 'Auto IMF intervention',
						payload: {
							changedPolicies: imfResult.changedPolicies,
							priceAdjustment: imfResult.priceAdjustment,
						},
					});
				}
				if (game.data.pendingImfPriceAdjustment) {
					game.resolveImfPriceAdjustments();
					appendLog({ type: 'game:productionImfPrices', label: 'Auto keep IMF price levels' });
				}
				game.data.productionStep = 'payTaxes';
				game.payTaxes();
				appendLog({ type: 'game:productionPayTaxes', label: 'Auto production: taxes and IMF' });
				game.data.productionStep = null;
				game.data.phase = GamePhaseEnum.elections;
				appendPhaseEvents(
					createDeltaPhaseEvents(
						game,
						beforeProduction,
						GamePhaseEnum.production,
						'Production phase',
						'Produced goods and services, paid wages, covered needs, checked IMF pressure, and paid taxes.',
					),
				);
				autoElections();
			};

			const autoFinishRole = (roleName: RoleName) => {
				appendLog({ type: `${roleName}:finish`, role: roleName, label: 'Auto finish role' });
				const activeRoles = game.activeRoleNames;
				const index = activeRoles.indexOf(roleName);
				if (index < activeRoles.length - 1) {
					game.data.currentRoleName = activeRoles[index + 1];
					return;
				}

				if (game.data.turn >= 5) {
					autoProduction();
					return;
				}

				for (const role of Object.values(game.data.roles)) role.data.usedActions = [];
				game.data.phase = GamePhaseEnum.action;
				game.data.currentRoleName = activeRoles[0] ?? null;
				game.data.turn += 1;
			};

			while (game.data.phase !== GamePhaseEnum.finished && steps++ < 600) {
				if (game.data.phase === GamePhaseEnum.production) {
					autoProduction();
					continue;
				}
				if (game.data.phase === GamePhaseEnum.elections || game.data.phase === GamePhaseEnum.scoring) {
					autoElections();
					continue;
				}
				if (game.data.phase !== GamePhaseEnum.action) break;

				const roleName = game.data.currentRoleName ?? game.activeRoleNames[0];
				if (!roleName) break;
				game.data.currentRoleName = roleName;
				const role = game.data.roles[roleName];

				if (!role.data.usedActions.includes('basic')) {
					game.runActionNow(`${roleName}:pass` as ActionEventName);
					const discardedCard = discardActionCard(game, roleName);
					role.data.usedActions.push('basic');
					appendLog({ type: `${roleName}:pass`, role: roleName, label: 'Auto pass main', payload: { discardedCard } });
				}
				if (!role.data.usedActions.includes('free')) {
					game.runActionNow(`${roleName}:skip` as ActionEventName);
					role.data.usedActions.push('free');
					appendLog({ type: `${roleName}:skip`, role: roleName, label: 'Auto skip free' });
				}
				autoFinishRole(roleName);
			}

			if (steps >= 600 && game.data.phase !== GamePhaseEnum.finished) {
				throw new Error('Solo run hit the safety limit before finishing');
			}
			setApiError(null);
			setVersion(v => v + 1);
			publishRoomState();
		} catch (error) {
			setApiError(error instanceof Error ? error.message : String(error));
			setVersion(v => v + 1);
		}
	}, [appendLog, appendPhaseEvents, game, publishRoomState]);

	return useMemo(
		() => ({
			game,
			playerCount,
			sessionId,
			room,
			actionLog,
			apiError,
			version,
			phaseEvents,
			phaseReviewOpen,
			resetGame,
			connectRoom,
			showPhaseReview,
			dismissPhaseReview,
			performTurnAction,
			playCard,
			performEventAction,
			resolveCardEffect,
			manualAdjust,
			chooseMiddleClassSetupWorker,
			refreshCompanyMarket,
			finishCurrentRole,
			autoPlayFullGame,
			beginProduction,
			runProduction,
			resolveCoverNeeds,
			resolveImfPriceAdjustments,
			resolveElections,
			runScoring,
		}),
		[
			actionLog,
			apiError,
			autoPlayFullGame,
			beginProduction,
			chooseMiddleClassSetupWorker,
			connectRoom,
			dismissPhaseReview,
			finishCurrentRole,
			game,
			manualAdjust,
			performEventAction,
			performTurnAction,
			playCard,
			resolveCardEffect,
			refreshCompanyMarket,
			playerCount,
			phaseEvents,
			phaseReviewOpen,
			resetGame,
			resolveCoverNeeds,
			resolveImfPriceAdjustments,
			resolveElections,
			runProduction,
			runScoring,
			room,
			sessionId,
			showPhaseReview,
			version,
		],
	);
}

const phaseRoleLabels: Record<RoleName, string> = {
	[RoleEnum.workingClass]: 'Working Class',
	[RoleEnum.middleClass]: 'Middle Class',
	[RoleEnum.capitalist]: 'Capitalist Class',
	[RoleEnum.state]: 'State',
};

const trackedResources = [
	ResourceEnum.money,
	ResourceEnum.food,
	ResourceEnum.luxury,
	ResourceEnum.healthcare,
	ResourceEnum.education,
	ResourceEnum.influence,
] as const;

const foreignMarketCardsById = new Map(foreignMarketCards.map(card => [card.id, card]));
const businessDealCardsById = new Map(businessDealCards.map(card => [card.id, card]));

type RolePhaseSnapshot = {
	score: number;
	resources: Partial<Record<Resource, number>>;
	loans: number;
	hand: number;
	market: number;
	events: number;
	companies: number;
	workers?: {
		total: number;
		unemployed: number;
		unions: number;
		byType: Record<string, number>;
	};
};

type GameSnapshot = Partial<Record<RoleName, RolePhaseSnapshot>>;

function collectGameSnapshot(game: Game): GameSnapshot {
	const result: GameSnapshot = {};
	for (const roleName of visiblePhaseRoles(game)) result[roleName] = collectRoleSnapshot(game, roleName);
	return result;
}

function visiblePhaseRoles(game: Game) {
	const roles = [...game.activeRoleNames];
	if (!roles.includes(RoleEnum.state)) roles.push(RoleEnum.state);
	return roles;
}

function collectRoleSnapshot(game: Game, roleName: RoleName): RolePhaseSnapshot {
	const data = game.data.roles[roleName].data as any;
	const resources: Partial<Record<Resource, number>> = {};
	for (const resource of trackedResources) {
		const manager = data.resources?.[resource];
		if (manager) resources[resource] = manager.value ?? 0;
	}
	const workers = Array.isArray(data.workers) ? data.workers : null;
	return {
		score: data.score ?? 0,
		resources,
		loans: data.resources?.money?.loans ?? 0,
		hand: data.actionHand?.length ?? 0,
		market: data.companyMarket?.length ?? 0,
		events: data.eventCards?.length ?? 0,
		companies: data.companies?.length ?? 0,
		workers: workers
			? {
					total: workers.length,
					unemployed: workers.filter((worker: any) => !worker.company && !worker.union).length,
					unions: workers.filter((worker: any) => worker.union).length,
					byType: workers.reduce((counts: Record<string, number>, worker: any) => {
						counts[worker.type] = (counts[worker.type] ?? 0) + 1;
						return counts;
					}, {}),
				}
			: undefined,
	};
}

function createPreparationEvents(game: Game, before: GameSnapshot): PhaseEventDraft[] {
	const after = collectGameSnapshot(game);
	const businessDeals = game.data.board.businessDealCards.map(id => cardName(businessDealCardsById, id));
	const events: PhaseEventDraft[] = [
		{
			round: game.data.round,
			phase: GamePhaseEnum.preparation,
			title: `Round ${game.data.round} preparation`,
			detail: 'Cleanup is complete; the table advances market cards, role upkeep, and workpool changes in order.',
			chips: [
				{ label: 'Round', value: `${game.data.round} / 5`, tone: 'neutral' },
				{ label: 'Turn', value: '1', tone: 'neutral' },
			],
		},
		{
			round: game.data.round,
			phase: GamePhaseEnum.preparation,
			title: 'Export market refreshed',
			detail: 'The Foreign Market card is replaced before Capitalist export actions for the round.',
			chips: [{ label: 'Export', value: cardName(foreignMarketCardsById, game.data.board.foreignMarketCard) }],
		},
		{
			round: game.data.round,
			phase: GamePhaseEnum.preparation,
			title: 'Business deals revealed',
			detail: businessDeals.length
				? 'Capitalist business deal options are refreshed for Make Business Deal.'
				: 'No business deals are revealed under the current Foreign Trade policy.',
			chips: businessDeals.length
				? businessDeals.map((deal, index) => ({ label: `Deal ${index + 1}`, value: deal }))
				: [{ label: 'Deals', value: 'none', tone: 'neutral' }],
		},
		{
			round: game.data.round,
			phase: GamePhaseEnum.preparation,
			title: 'Immigration and workpools',
			detail: 'Working and Middle Class setup workers enter their workpools before the first action turn.',
			chips: [
				{ label: 'Policy', value: `${game.getPolicy(PolicyEnum.immigration)} / class`, tone: 'neutral' },
				...preparationWorkerChips(game, before, after),
			],
		},
	];

	return [
		...events,
		...createDeltaPhaseEvents(
			game,
			before,
			GamePhaseEnum.preparation,
			'Preparation updates',
			'Role setup effects from the new round preparation step.',
			{ includeWorkers: true, includeHands: true, includeMarkets: true },
		),
	];
}

function preparationWorkerChips(game: Game, before: GameSnapshot, after: GameSnapshot): PhaseEventChip[] {
	return ([RoleEnum.workingClass, RoleEnum.middleClass] as const)
		.filter(roleName => game.activeRoleNames.includes(roleName))
		.map(roleName => {
			const previous = before[roleName]?.workers?.total ?? 0;
			const current = after[roleName]?.workers?.total ?? 0;
			return {
				label: phaseRoleLabels[roleName],
				value: `${current - previous > 0 ? '+' : ''}${current - previous}`,
				tone: current > previous ? 'good' : 'neutral',
			} satisfies PhaseEventChip;
		});
}

function createDeltaPhaseEvents(
	game: Game,
	before: GameSnapshot,
	phase: GamePhase,
	title: string,
	detail: string,
	options: { includeWorkers?: boolean; includeHands?: boolean; includeMarkets?: boolean } = {},
): PhaseEventDraft[] {
	const after = collectGameSnapshot(game);
	return visiblePhaseRoles(game)
		.map(roleName => {
			const chips = createDeltaChips(before[roleName], after[roleName], options);
			if (!chips.length) return null;
			return {
				round: game.data.round,
				phase,
				role: roleName,
				title: `${phaseRoleLabels[roleName]} ${title}`,
				detail,
				chips,
			};
		})
		.filter(Boolean) as PhaseEventDraft[];
}

function createDeltaChips(
	before: RolePhaseSnapshot | undefined,
	after: RolePhaseSnapshot | undefined,
	options: { includeWorkers?: boolean; includeHands?: boolean; includeMarkets?: boolean },
) {
	if (!before || !after) return [];
	const chips: PhaseEventChip[] = [];
	addDeltaChip(chips, 'VP', before.score, after.score);
	for (const resource of trackedResources) {
		addDeltaChip(chips, resource, before.resources[resource] ?? 0, after.resources[resource] ?? 0);
	}
	addDeltaChip(chips, 'Loans', before.loans, after.loans, true);
	if (options.includeHands) addDeltaChip(chips, 'Hand', before.hand, after.hand);
	if (options.includeMarkets) {
		addDeltaChip(chips, 'Market', before.market, after.market);
		addDeltaChip(chips, 'Events', before.events, after.events);
	}
	if (options.includeWorkers && before.workers && after.workers) {
		addDeltaChip(chips, 'Workers', before.workers.total, after.workers.total);
		addDeltaChip(chips, 'Unemployed', before.workers.unemployed, after.workers.unemployed);
		addDeltaChip(chips, 'Unions', before.workers.unions, after.workers.unions);
		for (const type of Object.keys(after.workers.byType)) {
			addDeltaChip(chips, type, before.workers.byType[type] ?? 0, after.workers.byType[type] ?? 0);
		}
	}
	return chips;
}

function addDeltaChip(chips: PhaseEventChip[], label: string, before: number, after: number, inverted = false) {
	const diff = after - before;
	if (!diff) return;
	const good = inverted ? diff < 0 : diff > 0;
	chips.push({
		label,
		value: `${diff > 0 ? '+' : ''}${diff}`,
		tone: good ? 'good' : 'bad',
	});
}

function createFinishedEvent(game: Game): PhaseEventDraft {
	const winners = game.data.winners.map(role => phaseRoleLabels[role]).join(', ');
	return {
		round: game.data.round,
		phase: GamePhaseEnum.finished,
		title: winners ? `Winner: ${winners}` : 'Shared victory',
		detail: 'Final scores are locked. Ties are resolved by policy preference, State priority, then voting cubes.',
		chips: game.activeRoleNames.map(roleName => ({
			label: phaseRoleLabels[roleName],
			value: `${game.data.finalScores[roleName] ?? game.data.roles[roleName].data.score} VP`,
			tone: game.data.winners.includes(roleName) ? 'good' : 'neutral',
		})),
	};
}

function cardName<T extends { id: string; name: string }>(cards: Map<string, T>, id: string | null | undefined) {
	if (!id) return 'none';
	return cards.get(id)?.name ?? id;
}

function discardActionCard(game: Game, roleName: RoleName) {
	const role = game.data.roles[roleName];
	const [cardId] = role.data.actionHand;
	if (!cardId) return null;
	role.data.actionHand = role.data.actionHand.slice(1);
	role.data.actionDiscard.push(cardId);
	const card = actionCardsByRole[roleName].find(item => item.id === cardId);
	return card ? { id: card.id, name: card.name } : { id: cardId };
}

export const GameContextProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
	const value = useGameControllerValue();
	return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
};

export function useGameController() {
	return useContext(GameContext);
}

const useGame = () => useGameController().game;

export default useGame;
