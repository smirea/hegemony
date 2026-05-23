import { beforeEach, expect, test, describe, vi } from 'vitest';

import { GamePhaseEnum, PolicyEnum, ResourceEnum, RoleEnum, type RoleName } from '../types';
import { createGameUtils } from './testUtils';

import type Game from '../Game';

const { tick, nextAndTick, addInput, requestPlayerInput, findAction, initGame, addWorkers, eachWorker } =
	createGameUtils();

let game: Game;

function setupFoodUnionWorkers() {
	const foodCompany = game.data.roles.capitalist.company('c-food');
	const publicFoodCompany = game.data.roles.state.company('s2');
	const companyWorkers = addWorkers(5, { type: 'unskilled', committed: false, company: null });
	const [unionWorker] = addWorkers(1, { type: 'food', committed: false, company: null });
	const foodCompanyWorkers = companyWorkers.slice(0, 3);
	const supportWorkers = companyWorkers.slice(3);
	game.assignWorkers(foodCompanyWorkers.map(workerId => ({ target: 'company', companyId: foodCompany.id, workerId })));
	game.assignWorkers(
		supportWorkers.map(workerId => ({ target: 'company', companyId: publicFoodCompany.id, workerId })),
	);
	eachWorker(companyWorkers, worker => {
		worker.committed = false;
	});
	return { unionWorker, supportWorkers, publicFoodCompany };
}

describe('game:start', () => {
	beforeEach(async () => {
		game = await initGame(['capitalist', 'workingClass'], { setupBoard: false });
	});
	test('sorts players by role', async () => {
		await nextAndTick('game:start');
		expect(game.data.players[0].role).toBe(RoleEnum.workingClass);
		expect(game.data.players[1].role).toBe(RoleEnum.capitalist);
		expect(game.data.currentRoleName).toBe(null);
	});

	test('rejects invalid role sets for the player count', async () => {
		game = await initGame([RoleEnum.workingClass, RoleEnum.middleClass], { setupBoard: false });
		await expect(nextAndTick('game:start')).rejects.toThrow(/2-player games/);
	});
});

describe('started game', () => {
	beforeEach(async () => {
		game = await initGame(['capitalist', 'workingClass'], { setupBoard: false });
		await nextAndTick('game:start');
	});

	test('request input', async () => {
		addInput('game:roleTurn', 'workingClass:proposeBill');
		await tick('game:roleTurn');
		expect(requestPlayerInput).toHaveBeenCalledOnce();
		expect(requestPlayerInput).toHaveBeenCalledWith('game:roleTurn');
		expect(findAction('game:roleTurn').data).toEqual('workingClass:proposeBill');
	});

	test('throws if out of turn', async () => {
		addInput('game:roleTurn', 'capitalist:proposeBill');
		await expect(tick('game:roleTurn')).rejects.toThrow(
			'Event(game:roleTurn) player input validation failed: currentTurn',
		);
	});

	test('turn:end', async () => {
		game.data.board.policies.fiscalPolicy = 1;
		game.data.board.policies.healthcare = 1;
		game.data.roles.workingClass.data.resources.healthcare.add(10);
		addInput('game:roleTurn', 'workingClass:proposeBill');
		addInput('workingClass:proposeBill', { value: 2, policy: 'fiscalPolicy' });
		addInput('game:roleTurn', 'workingClass:useHealthcare');
		addInput('workingClass:useHealthcare', {});
		addInput('game:roleTurn', 'capitalist:proposeBill');
		addInput('capitalist:proposeBill', { value: 0, policy: 'healthcare' });
		addInput('game:roleTurn', 'capitalist:skip');
		await tick('game:turnEnd');
		expect(requestPlayerInput).toHaveBeenCalledTimes(7);
		expect(game.data.roles.workingClass.data.resources.healthcare.value).toBe(7);
		expect(game.data.roles.workingClass.data.score).toBe(3);
		expect(game.data.board.policyProposals.fiscalPolicy).toEqual({
			role: 'workingClass',
			value: 2,
		});
		expect(game.data.board.policyProposals.healthcare).toEqual({
			role: 'capitalist',
			value: 0,
		});
	});
});

describe('full game flow', () => {
	test('resolves proposed bills through elections', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass]);
		game.data.board.policies.taxation = 0;
		game.data.board.policyProposals.taxation = {
			role: RoleEnum.workingClass,
			value: 1,
		};
		game.data.board.votingCubeBag = {
			workingClass: 5,
			middleClass: 0,
			capitalist: 0,
		};

		addInput('game:electionsCarryOut', {
			taxation: {
				preferences: {
					workingClass: true,
					capitalist: false,
				},
				influence: {},
			},
		});
		await nextAndTick('game:electionsCarryOut');

		expect(game.data.board.policies.taxation).toBe(1);
		expect(game.data.board.policyProposals.taxation).toBeUndefined();
		expect(game.data.roles.workingClass.data.score).toBe(3);
	});

	test('draws voting cubes randomly from the weighted bag', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass]);
		game.data.board.policies.taxation = 0;
		game.data.board.policyProposals.taxation = {
			role: RoleEnum.workingClass,
			value: 1,
		};
		game.data.board.votingCubeBag = {
			workingClass: 1,
			middleClass: 0,
			capitalist: 100,
		};
		const random = vi.spyOn(Math, 'random').mockReturnValue(0.999);

		try {
			addInput('game:electionsCarryOut', {
				taxation: {
					preferences: {
						workingClass: true,
						capitalist: true,
					},
					influence: {},
				},
			});
			await nextAndTick('game:electionsCarryOut');
		} finally {
			random.mockRestore();
		}

		expect(game.data.board.votingCubeBag.workingClass).toBe(1);
		expect(game.data.board.votingCubeBag.capitalist).toBe(95);
	});

	test('keeps remaining source workers when an assignment refills the source company', async () => {
		game = await initGame();
		const source = game.data.roles.capitalist.company('c-food');
		const target = game.data.roles.state.company('s2');
		const sourceWorkers = addWorkers(3, { committed: false, company: null });
		game.assignWorkers(sourceWorkers.map(workerId => ({ target: 'company', companyId: source.id, workerId })));
		eachWorker(sourceWorkers, worker => {
			worker.committed = false;
		});
		const [replacement, targetMate] = addWorkers(2, { committed: false, company: null });

		game.assignWorkers([
			{ target: 'company', companyId: target.id, workerId: sourceWorkers[0] },
			{ target: 'company', companyId: target.id, workerId: targetMate },
			{ target: 'company', companyId: source.id, workerId: replacement },
		]);

		expect(source.workers.toSorted()).toEqual([sourceWorkers[1], sourceWorkers[2], replacement].toSorted());
		expect(target.workers.toSorted()).toEqual([sourceWorkers[0], targetMate].toSorted());
		for (const workerId of [sourceWorkers[1], sourceWorkers[2], replacement]) {
			expect(game.data.roles.workingClass.worker(workerId).company).toBe(source.id);
		}
	});

	test('counts Working Class workers in the company industry for trade union eligibility', async () => {
		game = await initGame();
		const { unionWorker } = setupFoodUnionWorkers();

		expect(game.countWorkingClassIndustryWorkers('food')).toBe(5);

		game.assignWorkers([{ target: 'union', workerId: unionWorker }]);

		expect(game.data.roles.workingClass.worker(unionWorker)).toMatchObject({
			union: true,
			committed: true,
			company: null,
		});
	});

	test('releases trade union workers and strike tokens when the industry is no longer staffed', async () => {
		game = await initGame();
		const { unionWorker, supportWorkers, publicFoodCompany } = setupFoodUnionWorkers();
		game.assignWorkers([{ target: 'union', workerId: unionWorker }]);
		publicFoodCompany.strike = true;
		const [middleWorker] = addWorkers(1, {
			role: RoleEnum.middleClass,
			type: 'unskilled',
			committed: false,
			company: null,
		});
		const middleCompany = game.data.roles.middleClass.company('m-influence');

		game.assignWorkers([
			{ target: 'company', companyId: middleCompany.id, workerId: middleWorker },
			{ target: 'company', companyId: middleCompany.id, workerId: supportWorkers[0] },
		]);

		expect(game.countWorkingClassIndustryWorkers('food')).toBe(3);
		expect(publicFoodCompany.workers).toEqual([]);
		expect(publicFoodCompany.strike).toBe(false);
		expect(game.data.roles.workingClass.worker(unionWorker)).toMatchObject({
			union: false,
			committed: false,
			company: null,
		});
	});

	test('lets struck Middle Class companies produce their base output only', async () => {
		game = await initGame();
		const company = game.data.roles.middleClass.company('m-influence');
		const [middleWorker] = addWorkers(1, { role: RoleEnum.middleClass, type: 'unskilled', committed: false });
		const [workingWorker] = addWorkers(1, { type: 'unskilled', committed: false });
		game.assignWorkers([
			{ target: 'company', companyId: company.id, workerId: middleWorker },
			{ target: 'company', companyId: company.id, workerId: workingWorker },
		]);
		company.wages = 'l1';
		company.strike = true;

		game.produceGoodsAndServices();

		expect(game.data.roles.middleClass.data.resources.influence.value).toBe(5);
		expect(game.data.roles.workingClass.data.resources.influence.value).toBe(1);
		expect(game.data.roles.workingClass.data.resources.money.value).toBe(0);
		expect(company.strike).toBe(false);
	});

	test('resolves demonstration pressure during production', async () => {
		game = await initGame();
		addWorkers(5, { committed: false, company: null });
		game.data.roles.workingClass.data.demonstration = true;
		game.data.roles.capitalist.data.score = 20;
		game.data.roles.middleClass.data.score = 12;
		game.data.roles.state.data.score = 8;

		game.produceGoodsAndServices();

		expect(game.data.roles.workingClass.data.demonstration).toBe(false);
		expect(game.data.roles.workingClass.data.resources.influence.value).toBe(1);
		expect(game.data.roles.capitalist.data.score).toBe(15);
		expect(game.data.roles.middleClass.data.score).toBe(12);
		expect(game.data.roles.state.data.score).toBe(8);
	});

	test('honors the Working Class demonstration allocation', async () => {
		game = await initGame([RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist, RoleEnum.state]);
		addWorkers(6, { committed: false, company: null });
		game.data.roles.workingClass.data.demonstration = true;
		game.data.roles.capitalist.data.score = 20;
		game.data.roles.middleClass.data.score = 20;
		game.data.roles.state.data.score = 20;

		game.resolveDemonstrationPenalty({
			capitalist: 2,
			middleClass: 3,
			state: 1,
		});

		expect(game.data.roles.capitalist.data.score).toBe(18);
		expect(game.data.roles.middleClass.data.score).toBe(17);
		expect(game.data.roles.state.data.score).toBe(19);
		expect(game.data.roles.workingClass.data.demonstration).toBe(false);
	});

	test('caps demonstration VP loss by empty company spaces', async () => {
		game = await initGame();
		addWorkers(20, { committed: false, company: null });
		game.data.roles.workingClass.data.demonstration = true;
		game.data.roles.capitalist.data.score = 20;
		game.data.roles.middleClass.data.score = 20;
		game.data.roles.state.data.score = 20;
		game.data.roles.capitalist.data.companies = Array.from({ length: 12 }, (_, index) => ({
			id: `full-cap-${index}`,
			workers: [],
			wages: 'l1',
		}));

		game.resolveDemonstrationPenalty();

		expect(game.data.roles.capitalist.data.score).toBe(20);
		expect(game.data.roles.middleClass.data.score).toBe(14);
		expect(game.data.roles.state.data.score).toBe(13);
		expect(game.data.roles.workingClass.data.demonstration).toBe(false);
	});

	test('clears demonstration when labor pressure is no longer high enough', async () => {
		game = await initGame();
		game.data.roles.workingClass.data.demonstration = true;

		game.settleWorkerPlacement();

		expect(game.data.roles.workingClass.data.demonstration).toBe(false);
	});

	test('caps State production at public storage capacity', async () => {
		game = await initGame();
		const company = game.data.roles.state.company('s1');
		const workers = addWorkers(3, { committed: false, company: null });
		game.assignWorkers(workers.map(workerId => ({ target: 'company', companyId: company.id, workerId })));
		game.data.roles.state.data.resources.money.add(100);
		game.data.roles.state.data.resources.food.add(11);

		game.produceCompanyById(company.id);

		expect(game.data.roles.state.data.resources.food.value).toBe(12);
	});

	test('caps Capitalist production and free trade zone overflow', async () => {
		game = await initGame();
		const company = game.data.roles.capitalist.company('c-food');
		const workers = addWorkers(3, { committed: false, company: null });
		game.assignWorkers(workers.map(workerId => ({ target: 'company', companyId: company.id, workerId })));
		game.data.roles.capitalist.data.resources.money.add(100);
		game.data.roles.capitalist.data.resources.food.add(7);
		game.data.roles.capitalist.data.freeTradeZoneResources.food.add(7);

		game.produceCompanyById(company.id);

		expect(game.data.roles.capitalist.data.resources.food.value).toBe(8);
		expect(game.data.roles.capitalist.data.freeTradeZoneResources.food.value).toBe(8);
	});

	test('buys food from local sellers during Cover Needs before using the foreign market', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass]);
		game.data.board.policies.foreignTrade = 0;
		game.data.roles.workingClass.data.resources.money.add(100);
		game.data.roles.capitalist.data.resources.food.add(3);
		game.data.roles.capitalist.data.priceLevels.food = 0;

		game.coverNeeds();

		expect(game.data.roles.workingClass.data.resources.money.value).toBe(73);
		expect(game.data.roles.capitalist.data.resources.money.value).toBe(27);
		expect(game.data.roles.capitalist.data.resources.food.value).toBe(0);
		expect(game.data.roles.state.data.resources.money.value).toBe(0);
	});

	test('uses chosen food sources during Cover Needs', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass]);
		game.data.board.policies.foreignTrade = 2;
		game.data.roles.workingClass.data.resources.money.add(100);
		game.data.roles.capitalist.data.resources.food.add(3);
		game.data.roles.state.data.resources.food.add(3);

		game.coverNeeds({
			workingClass: {
				state: 2,
				'foreign-market': 1,
			},
		});

		expect(game.data.roles.workingClass.data.resources.money.value).toBe(66);
		expect(game.data.roles.capitalist.data.resources.food.value).toBe(3);
		expect(game.data.roles.capitalist.data.resources.money.value).toBe(0);
		expect(game.data.roles.state.data.resources.food.value).toBe(1);
		expect(game.data.roles.state.data.resources.money.value).toBe(24);
	});

	test('rejects Cover Needs allocations that overdraw a local source', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass]);
		game.data.roles.workingClass.data.resources.money.add(100);
		game.data.roles.capitalist.data.resources.food.add(1);

		expect(() =>
			game.coverNeeds({
				workingClass: {
					capitalist: 3,
				},
			}),
		).toThrow('capitalist does not have 3 food for cover needs');
	});

	test('uses the pre-IMF labor market for income taxes when IMF changes it', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass]);
		game.data.roles.capitalist.data.companies = [];
		game.data.roles.workingClass.data.resources.money.add(100);
		game.data.roles.state.data.resources.money.addLoans(2);
		game.data.board.policies.fiscalPolicy = 2;
		game.data.board.policies.laborMarket = 0;
		game.data.board.policies.taxation = 0;

		game.checkImf();
		expect(game.data.board.policies.laborMarket).toBe(1);
		expect(game.data.laborMarketForIncomeTax).toBe(0);

		game.payTaxes();

		expect(game.data.roles.workingClass.data.resources.money.value).toBe(82);
		expect(game.data.roles.state.data.resources.money.value).toBe(18);
		expect(game.data.laborMarketForIncomeTax).toBe(null);
	});

	test('creates optional price adjustments when IMF changes import/service prices', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.middleClass, RoleEnum.workingClass]);
		game.data.roles.state.data.resources.money.addLoans(2);
		game.data.board.policies.fiscalPolicy = 2;
		game.data.board.policies.healthcare = 1;
		game.data.board.policies.education = 2;
		game.data.board.policies.foreignTrade = 1;
		game.data.roles.capitalist.data.priceLevels.healthcare = 0;
		game.data.roles.middleClass.data.priceLevels.healthcare = 1;

		game.checkImf();

		expect(game.data.pendingImfPriceAdjustment?.changedPolicies).toContain(PolicyEnum.healthcare);
		expect(game.data.pendingImfPriceAdjustment?.resources).toEqual([ResourceEnum.healthcare]);
		expect(game.data.pendingImfPriceAdjustment?.roles).toEqual([RoleEnum.middleClass, RoleEnum.capitalist]);
		expect(game.data.pendingImfPriceAdjustment?.defaults).toEqual({
			capitalist: { healthcare: 0 },
			middleClass: { healthcare: 1 },
		});

		game.resolveImfPriceAdjustments({
			capitalist: { healthcare: 2 },
			middleClass: { healthcare: 0 },
		});

		expect(game.data.roles.capitalist.data.priceLevels.healthcare).toBe(2);
		expect(game.data.roles.middleClass.data.priceLevels.healthcare).toBe(0);
		expect(game.data.pendingImfPriceAdjustment).toBe(null);
	});

	test('expands the public sector when fiscal policy moves toward A', async () => {
		game = await initGame([RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist, RoleEnum.state], {
			setupBoard: false,
			mockDefaultSetup: false,
			companyDecks: 'real',
		});
		game.setupBoard();
		const state = game.data.roles.state;
		const workingClass = game.data.roles.workingClass;
		const healthcareWorker = workingClass.newWorker('healthcare');
		const unskilledWorker = workingClass.newWorker('unskilled');
		const beforeMoney = state.data.resources.money.value;

		game.applyPolicyChange(PolicyEnum.fiscalPolicy, 1);

		expect(state.data.companies.map(company => company.id)).toEqual([
			's-university-hospital-1',
			's-technical-university-1',
			's-national-public-broadcasting-1',
			's-public-hospital-2',
			's-public-university-2',
			's-regional-tv-station-2',
		]);
		expect(state.data.resources.money.value).toBe(beforeMoney - 60);
		const assignedWorkers = state.company('s-public-hospital-2').workers;
		expect(assignedWorkers).toContain(healthcareWorker);
		expect(assignedWorkers).toHaveLength(2);
		const assignedUnskilled = assignedWorkers.find(workerId => workerId !== healthcareWorker)!;
		expect(workingClass.worker(assignedUnskilled).type).toBe('unskilled');
		expect(workingClass.worker(healthcareWorker)).toMatchObject({
			company: 's-public-hospital-2',
			committed: true,
		});
		expect(workingClass.worker(assignedUnskilled)).toMatchObject({
			company: 's-public-hospital-2',
			committed: true,
		});
		expect(workingClass.worker(unskilledWorker).company).toBe(null);
	});

	test('shrinks the public sector when fiscal policy moves toward C', async () => {
		game = await initGame([RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist, RoleEnum.state], {
			setupBoard: false,
			mockDefaultSetup: false,
			companyDecks: 'real',
		});
		game.setupBoard();
		const state = game.data.roles.state;
		const workingClass = game.data.roles.workingClass;
		game.applyPolicyChange(PolicyEnum.fiscalPolicy, 1);
		const healthcareWorker = workingClass.newWorker('healthcare');
		const unskilledWorker = workingClass.newWorker('unskilled');
		game.assignWorkers([
			{ target: 'company', companyId: 's-public-hospital-2', workerId: healthcareWorker },
			{ target: 'company', companyId: 's-public-hospital-2', workerId: unskilledWorker },
		]);
		const beforeMoney = state.data.resources.money.value;
		for (const resource of [
			ResourceEnum.food,
			ResourceEnum.healthcare,
			ResourceEnum.education,
			ResourceEnum.luxury,
			ResourceEnum.influence,
		] as const) {
			state.data.resources[resource].remove(state.data.resources[resource].value);
			state.data.resources[resource].add(15);
		}

		game.applyPolicyChange(PolicyEnum.fiscalPolicy, 2);

		expect(state.data.companies.map(company => company.id)).toEqual([
			's-university-hospital-1',
			's-technical-university-1',
			's-national-public-broadcasting-1',
		]);
		expect(state.data.resources.money.value).toBe(beforeMoney + 60);
		expect(state.data.companyDeck.seek('s-public-hospital-2', { safe: true })?.id).toBe('s-public-hospital-2');
		for (const workerId of [healthcareWorker, unskilledWorker]) {
			expect(workingClass.worker(workerId)).toMatchObject({
				company: null,
				committed: false,
			});
		}
		expect(state.data.resources.food.value).toBe(6);
		expect(state.data.resources.luxury.value).toBe(6);
		expect(state.data.resources.healthcare.value).toBe(12);
		expect(state.data.resources.education.value).toBe(12);
		expect(state.data.resources.influence.value).toBe(10);
	});

	test('draws one business deal during initial setup even when Foreign Trade starts at 6A', async () => {
		game = await initGame([RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist, RoleEnum.state], {
			setupBoard: false,
			mockDefaultSetup: false,
			companyDecks: 'real',
		});

		game.setupBoard();
		game.setupRound();

		expect(game.data.round).toBe(1);
		expect(game.data.board.policies.foreignTrade).toBe(0);
		expect(game.data.board.businessDealCards).toHaveLength(1);
	});

	test('returns immigration cards to the bottom and consumes worker supply', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass], { setupBoard: false });
		const deck = game.data.board.decks.immigrationDeck;
		const cardId = deck.ids.at(-1)!;
		const card = deck.seek(cardId);

		game.drawImmigrationCard(RoleEnum.workingClass);

		expect(deck.ids).toHaveLength(25);
		expect(deck.ids[0]).toBe(cardId);
		expect(game.data.roles.workingClass.data.workers.at(-1)?.type).toBe(card.workingClass);
		expect(game.data.roles.workingClass.data.availableWorkers[card.workingClass]).toBe(9);
	});

	test('falls back to legal worker supply when adding unavailable worker colors', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass], { setupBoard: false });
		const workingClass = game.data.roles.workingClass;
		workingClass.data.availableWorkers.food = 0;
		const skilledFallback = workingClass.newWorker('food');
		workingClass.data.availableWorkers.unskilled = 0;
		const unskilledFallback = workingClass.newWorker('unskilled', { fallbackType: 'healthcare' });

		expect(workingClass.worker(skilledFallback).type).toBe('unskilled');
		expect(workingClass.worker(unskilledFallback).type).toBe('healthcare');
		expect(workingClass.data.availableWorkers.healthcare).toBe(9);
	});

	test('returns shared winners when all tiebreakers are still tied', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass]);
		game.data.finalScores = {
			workingClass: 10,
			capitalist: 10,
		};
		game.data.board.policies = {
			fiscalPolicy: 1,
			laborMarket: 1,
			taxation: 1,
			healthcare: 1,
			education: 1,
			foreignTrade: 1,
			immigration: 1,
		};
		game.data.board.votingCubeBag = {
			workingClass: 5,
			middleClass: 0,
			capitalist: 5,
		};

		expect((game as any).getWinners()).toEqual([RoleEnum.workingClass, RoleEnum.capitalist]);
	});

	test('applies fixed event no-action penalties before state scoring', async () => {
		game = await initGame();
		const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-3-1';
		game.data.roles.state.data.eventDeck.drawById(eventId);
		game.data.roles.state.data.eventCards = [eventId];
		game.data.roles.state.data.legitimacy = {
			workingClass: 5,
			middleClass: 5,
			capitalist: 5,
		};

		game.scoreRound();

		expect(game.data.roles.state.data.eventCards).toEqual([]);
		expect(game.data.roles.state.data.eventDiscard).toContain(eventId);
		expect(game.data.roles.state.data.score).toBe(8);
		expect(game.data.roles.state.data.legitimacy).toEqual({
			workingClass: 3,
			middleClass: 2,
			capitalist: 2,
		});
	});

	test('defaults any-two event no-action penalties to the highest legitimacy classes', async () => {
		game = await initGame();
		const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-1';
		game.data.roles.state.data.eventDeck.drawById(eventId);
		game.data.roles.state.data.eventCards = [eventId];
		game.data.roles.state.data.legitimacy = {
			workingClass: 2,
			middleClass: 8,
			capitalist: 6,
		};

		game.scoreRound();

		expect(game.data.roles.state.data.eventCards).toEqual([]);
		expect(game.data.roles.state.data.eventDiscard).toContain(eventId);
		expect(game.data.roles.state.data.score).toBe(7);
		expect(game.data.roles.state.data.legitimacy).toEqual({
			workingClass: 1,
			middleClass: 4,
			capitalist: 3,
		});
	});

	test('applies chosen any-two event no-action penalty targets', async () => {
		game = await initGame();
		const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-1';
		game.data.roles.state.data.eventDeck.drawById(eventId);
		game.data.roles.state.data.eventCards = [eventId];
		game.data.roles.state.data.legitimacy = {
			workingClass: 2,
			middleClass: 8,
			capitalist: 6,
		};

		game.scoreRound({
			eventPenaltyTargets: {
				[eventId]: [RoleEnum.workingClass, RoleEnum.capitalist],
			},
		});

		expect(game.data.roles.state.data.eventCards).toEqual([]);
		expect(game.data.roles.state.data.eventDiscard).toContain(eventId);
		expect(game.data.roles.state.data.score).toBe(6);
		expect(game.data.roles.state.data.legitimacy).toEqual({
			workingClass: 1,
			middleClass: 4,
			capitalist: 3,
		});
	});

	test('rejects invalid any-two event no-action penalty targets', async () => {
		game = await initGame();
		const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-1';
		game.data.roles.state.data.eventDeck.drawById(eventId);
		game.data.roles.state.data.eventCards = [eventId];

		expect(() =>
			game.scoreRound({
				eventPenaltyTargets: {
					[eventId]: [RoleEnum.workingClass, RoleEnum.workingClass],
				},
			}),
		).toThrow('event no-action penalty needs two different classes');
	});

	test('plays five complete rounds with basic pass and free skip actions', async () => {
		game = await initGame([RoleEnum.capitalist, RoleEnum.workingClass], {
			setupBoard: false,
			mockDefaultSetup: false,
			companyDecks: 'real',
		});

		const roles: RoleName[] = [RoleEnum.workingClass, RoleEnum.capitalist];
		for (let round = 0; round < 5; ++round) {
			for (let turn = 0; turn < 5; ++turn) {
				for (const role of roles) {
					addInput('game:roleTurn', `${role}:pass`);
					addInput('game:roleTurn', `${role}:skip`);
				}
			}
		}

		game.next('game:start');
		await game.flush({ after: 'game:end' });

		expect(game.data.phase).toBe(GamePhaseEnum.finished);
		expect(game.data.round).toBe(5);
		expect(game.data.winners.length).toBeGreaterThan(0);
		expect(game.data.finalScores.workingClass).toBeTypeOf('number');
		expect(game.data.finalScores.capitalist).toBeTypeOf('number');
		expect(game.data.actionQueue.map(event => event.type)).toContain('game:productionProduceGoods');
		expect(game.data.actionQueue.map(event => event.type)).toContain('game:scoringStart');
	});
});
