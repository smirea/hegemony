import React, { useContext, useEffect, useMemo, useState } from 'react';
import { subscribe } from 'valtio/vanilla';
import Game from 'shared/logic/Game';
import { GamePhaseEnum, ResourceEnum, RoleEnum, type Resource, type RoleName } from 'shared/logic/types';
import { type ActionEventName, type PlayerInput } from 'shared/logic/types.generated';
import { actionCardsByRole, type ActionCard } from 'shared/logic/cards/actionCards';

import { createActionSession, logSessionAction, type LoggedAction } from './api';

type TurnActionInput<T extends ActionEventName> = T extends keyof PlayerInput ? PlayerInput[T] : never;

interface ManualAdjustment {
	role: RoleName;
	resource?: Resource;
	score?: number;
	amount: number;
}

interface GameController {
	game: Game;
	playerCount: number;
	sessionId: string | null;
	actionLog: LoggedAction[];
	apiError: string | null;
	version: number;
	resetGame: (playerCount: number) => void;
	performTurnAction: <T extends ActionEventName>(
		type: T,
		input?: TurnActionInput<T>,
		label?: string,
		payload?: unknown,
	) => void;
	playCard: (cardId: ActionCard['id']) => void;
	manualAdjust: (adjustment: ManualAdjustment) => void;
	finishCurrentRole: () => void;
	autoPlayFullGame: () => void;
	runProduction: () => void;
	resolveElections: (input: PlayerInput['game:electionsCarryOut']) => void;
	runScoring: () => void;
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
	return (card.requirements ?? []).every(requirement => {
		if (requirement.type !== 'policy') return true;
		const results = requirement.policies.map(policy => game.ifPolicy(policy));
		return requirement.mode === 'all' ? results.every(Boolean) : results.some(Boolean);
	});
}

function useGameControllerValue(): GameController {
	const [playerCount, setPlayerCount] = useState(3);
	const [game, setGame] = useState(() => createGame(3));
	const [version, setVersion] = useState(0);
	const [sessionId, setSessionId] = useState<string | null>(null);
	const [actionLog, setActionLog] = useState<LoggedAction[]>([]);
	const [apiError, setApiError] = useState<string | null>(null);
	const optimisticLogId = React.useRef(0);
	const pendingLogs = React.useRef<LoggedAction[]>([]);
	const logQueue = React.useRef(Promise.resolve());

	useEffect(() => subscribe(game.data, () => setVersion(v => v + 1)), [game]);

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

	useEffect(() => {
		let cancelled = false;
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
	}, [playerCount, game, sendLog]);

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

	const resetGame = React.useCallback((nextPlayerCount: number) => {
		setPlayerCount(nextPlayerCount);
		setGame(createGame(nextPlayerCount));
		setActionLog([]);
		optimisticLogId.current = 0;
		pendingLogs.current = [];
		logQueue.current = Promise.resolve();
		setApiError(null);
	}, []);

	const startNextTurn = React.useCallback(() => {
		for (const role of Object.values(game.data.roles)) role.data.usedActions = [];
		game.data.phase = GamePhaseEnum.action;
		game.data.currentRoleName = game.activeRoleNames[0] ?? null;
		game.data.turn += 1;
	}, [game]);

	const runScoring = React.useCallback(() => {
		game.data.phase = GamePhaseEnum.scoring;
		game.scoreRound();
		appendLog({ type: 'game:scoringStart', label: 'Scoring phase' });
		game.cleanupRound();
		if (game.data.round >= 5) {
			game.finalizeGame();
			appendLog({ type: 'game:end', label: 'Game end' });
			setVersion(v => v + 1);
			return;
		}
		game.setupRound();
		game.data.turn = 1;
		game.data.phase = GamePhaseEnum.action;
		game.data.currentRoleName = game.activeRoleNames[0] ?? null;
		for (const role of Object.values(game.data.roles)) role.data.usedActions = [];
		appendLog({ type: 'game:roundStart', label: `Round ${game.data.round} start` });
		setVersion(v => v + 1);
	}, [appendLog, game]);

	const runProduction = React.useCallback(() => {
		game.data.phase = GamePhaseEnum.production;
		game.data.currentRoleName = null;
		game.produceGoodsAndServices();
		appendLog({ type: 'game:productionProduceGoods', label: 'Production: goods and wages' });
		game.coverNeeds();
		appendLog({ type: 'game:productionCoverNeeds', label: 'Production: cover needs' });
		game.checkImf();
		game.payTaxes();
		appendLog({ type: 'game:productionPayTaxes', label: 'Production: taxes and IMF check' });
		game.data.phase = GamePhaseEnum.elections;
		if (Object.keys(game.data.board.policyProposals).length === 0) runScoring();
		else game.refillVotingBag();
		setVersion(v => v + 1);
	}, [appendLog, game, runScoring]);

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
			runProduction();
			return;
		} else {
			startNextTurn();
		}
		setVersion(v => v + 1);
	}, [appendLog, game, runProduction, startNextTurn]);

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
		},
		[appendLog, game],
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
			applySimpleCardEffects(game, currentRoleName, card);
			appendLog({
				type: `${currentRoleName}:playCard`,
				role: currentRoleName,
				label: `Played ${card.name}`,
				payload: {
					cardId,
					effects: card.stateEffects,
				},
			});
			setVersion(v => v + 1);
		},
		[appendLog, game],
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
		},
		[appendLog, game],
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
				game.data.phase = GamePhaseEnum.scoring;
				game.scoreRound();
				appendLog({ type: 'game:scoringStart', label: `Auto scoring round ${game.data.round}` });
				game.cleanupRound();
				if (game.data.round >= 5) {
					game.finalizeGame();
					appendLog({ type: 'game:end', label: 'Solo run complete' });
					return;
				}

				game.setupRound();
				game.data.turn = 1;
				game.data.phase = GamePhaseEnum.action;
				game.data.currentRoleName = game.activeRoleNames[0] ?? null;
				for (const role of Object.values(game.data.roles)) role.data.usedActions = [];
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
				game.data.phase = GamePhaseEnum.production;
				game.data.currentRoleName = null;
				game.produceGoodsAndServices();
				appendLog({ type: 'game:productionProduceGoods', label: 'Auto production: goods and wages' });
				game.coverNeeds();
				appendLog({ type: 'game:productionCoverNeeds', label: 'Auto production: needs' });
				game.checkImf();
				game.payTaxes();
				appendLog({ type: 'game:productionPayTaxes', label: 'Auto production: taxes and IMF' });
				game.data.phase = GamePhaseEnum.elections;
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
		} catch (error) {
			setApiError(error instanceof Error ? error.message : String(error));
			setVersion(v => v + 1);
		}
	}, [appendLog, game]);

	return useMemo(
		() => ({
			game,
			playerCount,
			sessionId,
			actionLog,
			apiError,
			version,
			resetGame,
			performTurnAction,
			playCard,
			manualAdjust,
			finishCurrentRole,
			autoPlayFullGame,
			runProduction,
			resolveElections,
			runScoring,
		}),
		[
			actionLog,
			apiError,
			autoPlayFullGame,
			finishCurrentRole,
			game,
			manualAdjust,
			performTurnAction,
			playCard,
			playerCount,
			resetGame,
			resolveElections,
			runProduction,
			runScoring,
			sessionId,
			version,
		],
	);
}

function applySimpleCardEffects(game: Game, roleName: RoleName, card: ActionCard) {
	const role = game.data.roles[roleName];
	for (const effect of card.stateEffects) {
		if (effect.type === 'money' && typeof effect.amount === 'number') {
			if (effect.action === 'gain' || effect.action === 'receive') role.data.resources.money.add(effect.amount);
			if (effect.action === 'spend' || effect.action === 'pay') {
				role.data.resources.money.remove(effect.amount, { canTakeLoans: true } as any);
			}
		}
		if (effect.type === 'resource' && typeof effect.amount === 'number' && effect.resource in role.data.resources) {
			const resource = role.data.resources[effect.resource as Resource];
			if (effect.action === 'gain' || effect.action === 'receive') resource.add(effect.amount);
			if (effect.action === 'spend' || effect.action === 'pay' || effect.action === 'discard')
				resource.remove(effect.amount);
		}
		if (effect.type === 'victory-points' && typeof effect.amount === 'number' && effect.action === 'gain') {
			role.data.score += effect.amount;
		}
		if (effect.type === 'prosperity' && typeof effect.amount === 'number' && 'increaseProsperity' in role) {
			for (let i = 0; i < effect.amount; ++i) role.increaseProsperity();
		}
		if (effect.type === 'vote' && effect.action === 'add-cubes' && typeof effect.amount === 'number') {
			if (roleName !== RoleEnum.state) {
				const playerRole = game.data.roles[roleName] as typeof game.data.roles.workingClass;
				const toAdd = Math.min(effect.amount, playerRole.data.availableVotingCubes);
				playerRole.data.availableVotingCubes -= toAdd;
				game.data.board.votingCubeBag[roleName] += toAdd;
			}
		}
		if (effect.type === 'capital' && effect.action === 'move-revenue-to-capital' && roleName === RoleEnum.capitalist) {
			game.data.roles.capitalist.data.resources.money.transferRevenueToCapital();
		}
	}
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
