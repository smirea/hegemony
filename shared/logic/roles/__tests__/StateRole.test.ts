import { createGameUtils } from 'shared/logic/__tests__/testUtils';
import { beforeEach, describe, expect, test } from 'vitest';
import { ResourceEnum, RoleEnum, RoleNameSchema } from 'shared/logic/types';

import type Game from 'shared/logic/Game';
import type StateRole from '../StateRole';

const { initGame, addInput, nextAndTick } = createGameUtils();

let st: StateRole;
let game: Game;

beforeEach(async () => {
	game = await initGame();
	st = game.data.roles.state;
});

describe('setupBoard', () => {
	test('uses the 2-player public company variants', async () => {
		game = await initGame([RoleEnum.workingClass, RoleEnum.capitalist], {
			setupBoard: false,
			mockDefaultSetup: false,
			companyDecks: 'real',
		});
		st = game.data.roles.state;

		st.setupBoard();

		expect(st.data.companies.map(company => company.id)).toEqual([
			's-public-hospital-1',
			's-public-university-1',
			's-regional-tv-station-1',
		]);
		expect(st.data.companyDeck.seek('s-university-hospital-1', { safe: true })).toBeUndefined();
		expect(st.data.companyDeck.seek('s-public-hospital-2', { safe: true })?.id).toBe('s-public-hospital-2');
	});

	test('uses the 3/4-player public company variants', async () => {
		game = await initGame([RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist, RoleEnum.state], {
			setupBoard: false,
			mockDefaultSetup: false,
			companyDecks: 'real',
		});
		st = game.data.roles.state;

		st.setupBoard();

		expect(st.data.companies.map(company => company.id)).toEqual([
			's-university-hospital-1',
			's-technical-university-1',
			's-national-public-broadcasting-1',
		]);
		expect(st.data.companyDeck.seek('s-public-hospital-1', { safe: true })).toBeUndefined();
		expect(st.data.companyDeck.seek('s-public-hospital-2', { safe: true })?.id).toBe('s-public-hospital-2');
	});
});

describe.skip('setupRound', () => {
	beforeEach(async () => {
		game = await initGame(undefined, { setupBoard: false });
		st = game.data.roles.state;
	});

	// todo
});

describe('onBuyGoods', () => {
	for (const resource of [ResourceEnum.healthcare, ResourceEnum.education] as const) {
		test(resource, () => {
			game.data.board.policies[resource] = 2;
			st.onBuyGoods('workingClass', resource, 7);
			expect(st.data.score).toBe(0);
			expect(st.data.legitimacy.workingClass).toBe(2);

			game.data.board.policies[resource] = 1;
			st.onBuyGoods('workingClass', resource, 7);
			expect(st.data.score).toBe(1);
			expect(st.data.legitimacy.workingClass).toBe(2);

			game.data.board.policies[resource] = 0;
			st.onBuyGoods('workingClass', resource, 7);
			expect(st.data.score).toBe(1);
			expect(st.data.legitimacy.workingClass).toBe(4);
		});
	}
});

describe('getPrice', () => {
	test('food', () => {
		expect(st.getPrice('food')).toBe(12);
	});
	test('healthcare', () => {
		game.data.board.policies.healthcare = 0;
		expect(st.getPrice('healthcare')).toBe(0);
		game.data.board.policies.healthcare = 1;
		expect(st.getPrice('healthcare')).toBe(5);
		game.data.board.policies.healthcare = 2;
		expect(st.getPrice('healthcare')).toBe(10);
	});
	test('education', () => {
		game.data.board.policies.education = 0;
		expect(st.getPrice('education')).toBe(0);
		game.data.board.policies.education = 1;
		expect(st.getPrice('education')).toBe(5);
		game.data.board.policies.education = 2;
		expect(st.getPrice('education')).toBe(10);
	});
	test('luxury', () => {
		expect(st.getPrice('luxury')).toBe(8);
	});
	test('influence', () => {
		expect(st.getPrice('influence')).toBe(10);
	});
});

describe('receiveBenefits', () => {
	test('resource', () => {
		st.data.benefits.workingClass = [
			{ type: 'resource', resource: 'food', amount: 5 },
			{ type: 'resource', resource: 'healthcare', amount: 3 },
		];
		st.data.benefitTurns.workingClass = game.data.turn;
		st.receiveBenefits('workingClass');
		expect(game.data.roles.workingClass.data.resources.food.value).toBe(5);
		expect(game.data.roles.workingClass.data.resources.healthcare.value).toBe(3);
		expect(st.data.benefitTurns.workingClass).toBe(null);
		expect(st.data.score).toBe(1);
	});
	test('voting-cube', () => {
		st.data.benefits.workingClass = [{ type: 'voting-cube', amount: 3 }];
		st.data.benefitTurns.workingClass = game.data.turn;
		st.receiveBenefits('workingClass');
		expect(game.data.board.votingCubeBag.workingClass).toBe(11);
		expect(st.data.benefitTurns.workingClass).toBe(null);
		expect(st.data.score).toBe(1);
	});
});

describe('basicActions', () => {
	describe('eventAction', () => {
		const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-1';

		test('condition:hasEvents', async () => {
			await expect(nextAndTick('state:eventAction')).rejects.toThrow(/hasEvents/);
		});
		test('validateInput:eventOnBoard', async () => {
			st.data.eventDeck.drawById(eventId);
			st.data.eventCards = [eventId];
			addInput('state:eventAction', 'missing-event');
			await expect(nextAndTick('state:eventAction')).rejects.toThrow(/eventOnBoard/);
		});
		test('run', async () => {
			st.data.eventDeck.drawById(eventId);
			st.data.eventCards = [eventId];
			addInput('state:eventAction', eventId);
			await nextAndTick('state:eventAction');

			expect(st.data.eventCards).toEqual([]);
			expect(st.data.eventDiscard).toContain(eventId);
		});
	});
	describe('meetWithPartyMps', () => {
		test('condition:hasVotingCubes', async () => {
			await expect(nextAndTick('state:meetWithPartyMps')).rejects.toThrow('hasVotingCubes');
		});
		test('run', async () => {
			expect(st.data.legitimacy.workingClass).toBe(2);
			st.data.resources.personalInfluence.add(5);
			addInput('state:meetWithPartyMps', RoleNameSchema.enum.workingClass);
			await nextAndTick('state:meetWithPartyMps');
			expect(st.data.legitimacy.workingClass).toBe(3);
			expect(st.data.resources.personalInfluence.value).toBe(3);
		});
	});
	describe('extraTax', () => {
		test('validateInput:lowestLegitimacyTargets', async () => {
			st.data.legitimacy = {
				workingClass: 5,
				middleClass: 4,
				capitalist: 3,
			};
			addInput('state:extraTax', [RoleNameSchema.enum.workingClass, RoleNameSchema.enum.middleClass]);
			await expect(nextAndTick('state:extraTax')).rejects.toThrow(/lowestLegitimacyTargets/);
		});
		test('run', async () => {
			game.data.roles.workingClass.data.resources.money.add(20);
			game.data.roles.middleClass.data.resources.money.add(5);
			game.data.roles.capitalist.data.resources.money.add(0);
			st.data.legitimacy = {
				workingClass: 5,
				middleClass: 4,
				capitalist: 3,
			};
			addInput('state:extraTax', [RoleNameSchema.enum.middleClass, RoleNameSchema.enum.capitalist]);
			await nextAndTick('state:extraTax');
			expect(st.data.resources.money.value).toBe(30);
			expect(st.data.legitimacy.workingClass).toBe(5);
			expect(st.data.legitimacy.middleClass).toBe(3);
			expect(st.data.legitimacy.capitalist).toBe(2);

			expect(game.data.roles.workingClass.data.resources.money.value).toBe(10);
			expect(game.data.roles.workingClass.data.resources.money.loans).toBe(0);

			expect(game.data.roles.middleClass.data.resources.money.value).toBe(45);
			expect(game.data.roles.middleClass.data.resources.money.loans).toBe(1);

			expect(game.data.roles.capitalist.data.resources.money.value).toBe(40);
			expect(game.data.roles.capitalist.data.resources.money.loans).toBe(1);
		});
	});
	describe('campaign', () => {
		test('condition:hasVotingCubes', async () => {
			addInput('state:campaign', 3);
			await expect(nextAndTick('state:campaign')).rejects.toThrow(/hasVotingCubes/);
		});
		test('rejects zero-count campaigns', async () => {
			st.data.resources.influence.add(1);
			addInput('state:campaign', 0);
			await expect(nextAndTick('state:campaign')).rejects.toThrow(/player input validation/);
		});
		test('run', async () => {
			st.data.resources.influence.add(5);
			addInput('state:campaign', 3);
			await nextAndTick('state:campaign');
			expect(st.data.resources.influence.value).toBe(2);
			expect(st.data.resources.personalInfluence.value).toBe(3);
			addInput('state:campaign', 3);
			await nextAndTick('state:campaign');
			expect(st.data.resources.influence.value).toBe(0);
			expect(st.data.resources.personalInfluence.value).toBe(5);
		});
	});
});
