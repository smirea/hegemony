import { expect, test } from 'vitest';

import Game from '../Game';
import { createGameFromSnapshot, serializeGame } from '../gameSnapshot';
import { RoleEnum } from '../types';

test('hydrates a playable game snapshot with decks, resources, and role helpers intact', () => {
	const game = new Game({
		players: [
			{ name: 'Working Class', role: RoleEnum.workingClass },
			{ name: 'Middle Class', role: RoleEnum.middleClass },
			{ name: 'Capitalist Class', role: RoleEnum.capitalist },
		],
	});
	game.setupBoard();
	game.setupRound();
	game.data.turn = 3;
	game.data.currentRoleName = RoleEnum.workingClass;
	game.data.roles.workingClass.data.resources.food.add(2);
	game.data.roles.workingClass.data.prosperityIndex.add(2);
	game.data.roles.workingClass.data.unions.food = true;
	game.data.roles.capitalist.data.resources.money.transferRevenueToCapital();
	game.data.roles.capitalist.data.resources.money.add(17);
	game.data.board.policyProposals.taxation = {
		role: RoleEnum.workingClass,
		value: 1,
	};
	game.data.board.policyProposalLocks.healthcare = RoleEnum.capitalist;
	game.data.board.lastDiscardedPolicyProposal = {
		policy: 'education',
		role: RoleEnum.middleClass,
		value: 0,
	};

	const snapshot = serializeGame(game);
	const restored = createGameFromSnapshot(snapshot);

	expect(restored.data.players).toEqual(game.data.players);
	expect(restored.data.turn).toBe(3);
	expect(restored.data.currentRoleName).toBe(RoleEnum.workingClass);
	expect(restored.data.roles.workingClass.active).toBe(true);
	expect(restored.data.roles.state.active).toBe(false);
	expect(restored.data.roles.workingClass.data.resources.food.value).toBe(2);
	expect(restored.data.roles.workingClass.getProsperityValue()).toBe(2);
	expect(restored.data.roles.workingClass.data.unions.food).toBe(true);
	expect(restored.data.roles.capitalist.data.resources.money.capital).toBe(120);
	expect(restored.data.roles.capitalist.data.resources.money.revenue).toBe(17);
	expect(restored.data.board.policyProposals.taxation).toEqual({
		role: RoleEnum.workingClass,
		value: 1,
	});
	expect(restored.data.board.policyProposalLocks.healthcare).toBe(RoleEnum.capitalist);
	expect(restored.data.board.lastDiscardedPolicyProposal).toEqual({
		policy: 'education',
		role: RoleEnum.middleClass,
		value: 0,
	});
	expect((restored.data.roles.capitalist.data.companyDeck as any).order).toEqual(
		(game.data.roles.capitalist.data.companyDeck as any).order,
	);
	expect(restored.getCompanyById('c-supermarket-2').company.workers.length).toBeGreaterThan(0);
	expect(restored.data.roles.workingClass.data.resources.money.add(1)).toBe(
		game.data.roles.workingClass.data.resources.money.value + 1,
	);
});
