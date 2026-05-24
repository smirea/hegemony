import { createGameUtils, createTestCompanyCard } from 'shared/logic/__tests__/testUtils';
import { beforeEach, describe, expect, test } from 'vitest';
import { CompanyWorkerTypeSchema, RoleEnum, WorkerTypeEnum } from 'shared/logic/types';
import _ from 'lodash';
import Deck from 'shared/logic/cards/Deck';

import type MiddleClassRole from '../MiddleClassRole';
import type Game from 'shared/logic/Game';
import type WorkingClassRole from '../WorkingClassRole';
import type CapitalistRole from '../CapitalistRole';
import type StateRole from '../StateRole';

const { initGame, addInput, nextAndTick, addWorkers, eachWorker } = createGameUtils();

let game: Game;
let wc: WorkingClassRole;
let cap: CapitalistRole;
let mc: MiddleClassRole;
let st: StateRole;

beforeEach(async () => {
	game = await initGame();
	wc = game.data.roles.workingClass;
	mc = game.data.roles.middleClass;
	cap = game.data.roles.capitalist;
	st = game.data.roles.state;
});

describe('createProposeBill', () => {
	const wc1 = {
		role: 'workingClass',
		value: 1,
	} as const;
	test('condition:hasVotes', async () => {
		game.data.board.policyProposals.education = wc1;
		game.data.board.policyProposals.fiscalPolicy = wc1;
		game.data.board.policyProposals.foreignTrade = wc1;
		addInput('workingClass:proposeBill', { policy: 'healthcare', value: 1 });
		await expect(nextAndTick('workingClass:proposeBill')).rejects.toThrow(/hasVotes/);
	});
	test('validateInput:notProposed', async () => {
		game.data.board.policyProposals.education = wc1;
		addInput('workingClass:proposeBill', { policy: 'education', value: 1 });
		await expect(nextAndTick('workingClass:proposeBill')).rejects.toThrow(/notProposed/);
	});
	test('validateInput:notBlocked', async () => {
		game.data.board.policyProposalLocks.education = 'capitalist';
		addInput('workingClass:proposeBill', { policy: 'education', value: 1 });
		await expect(nextAndTick('workingClass:proposeBill')).rejects.toThrow(/notBlocked/);
	});
	test('validateInput:isDifferent', async () => {
		addInput('workingClass:proposeBill', { policy: 'education', value: game.data.board.policies.education });
		await expect(nextAndTick('workingClass:proposeBill')).rejects.toThrow(/isDifferent/);
	});
	test('run', async () => {
		addInput('workingClass:proposeBill', { policy: 'education', value: 1 });
		await nextAndTick('workingClass:proposeBill');
		expect(game.data.board.policyProposals.education).toEqual(wc1);
	});
	test('run:immediateVote', async () => {
		wc.data.resources.influence.add(1);
		game.data.board.votingCubeBag = {
			workingClass: 5,
			middleClass: 0,
			capitalist: 0,
		};
		addInput('workingClass:proposeBill', {
			policy: 'education',
			value: 1,
			immediateVote: true,
		});
		await nextAndTick('workingClass:proposeBill');
		expect(game.data.board.policies.education).toEqual(1);
		expect(game.data.board.policyProposals.education).toBeUndefined();
		expect(wc.data.resources.influence.value).toEqual(0);
		expect(wc.data.score).toEqual(3);
	});
	test('validateInput:hasImmediateVoteInfluence', async () => {
		addInput('workingClass:proposeBill', {
			policy: 'education',
			value: 1,
			immediateVote: true,
		});
		await expect(nextAndTick('workingClass:proposeBill')).rejects.toThrow(/hasImmediateVoteInfluence/);
	});
	test('validateInput:hasVotingInfluence', async () => {
		wc.data.resources.influence.add(1);
		addInput('workingClass:proposeBill', {
			policy: 'education',
			value: 1,
			immediateVote: true,
			influence: { middleClass: 1 },
		});
		await expect(nextAndTick('workingClass:proposeBill')).rejects.toThrow(/hasVotingInfluence/);
	});
});

describe('createPayLoan', () => {
	test('condition:hasLoans', async () => {
		await expect(nextAndTick('workingClass:payLoan')).rejects.toThrow(/hasLoans/);
	});
	test('condition:hasMoney', async () => {
		wc.data.resources.money.addLoans(1);
		await expect(nextAndTick('workingClass:payLoan')).rejects.toThrow(/hasMoney/);
	});
	test('run', async () => {
		wc.data.resources.money.addLoans(1);
		wc.data.resources.money.add(55);
		await nextAndTick('workingClass:payLoan');
		expect(wc.data.resources.money.loans).toEqual(0);
		expect(wc.data.resources.money.value).toEqual(5);
	});
});

describe('createUseHealthcare', () => {
	test('condition:hasHealthcare', async () => {
		await expect(nextAndTick('workingClass:useHealthcare')).rejects.toThrow(/hasHealthcare/);
	});
	test('run', async () => {
		wc.data.resources.healthcare.add(5);
		addInput('workingClass:useHealthcare', {});
		await nextAndTick('workingClass:useHealthcare');
		expect(wc.data.resources.healthcare.value).toEqual(2);
		expect(wc.data.workers).toHaveLength(1);
		expect(wc.data.workers[0].type).toEqual(WorkerTypeEnum.unskilled);
		expect(wc.data.score).toEqual(3);
		expect(wc.data.availableWorkers.unskilled).toEqual(9);
	});
	test('run - skilled worker when unskilled supply is empty', async () => {
		wc.data.resources.healthcare.add(5);
		wc.data.availableWorkers.unskilled = 0;
		wc.data.availableWorkers.healthcare = 2;
		addInput('workingClass:useHealthcare', { workerType: WorkerTypeEnum.healthcare });
		await nextAndTick('workingClass:useHealthcare');
		expect(wc.data.workers).toHaveLength(1);
		expect(wc.data.workers[0].type).toEqual(WorkerTypeEnum.healthcare);
		expect(wc.data.availableWorkers.unskilled).toEqual(0);
		expect(wc.data.availableWorkers.healthcare).toEqual(1);
	});
	test('validateInput:hasAvailableHealthcareWorker', async () => {
		wc.data.resources.healthcare.add(5);
		wc.data.availableWorkers.unskilled = 0;
		addInput('workingClass:useHealthcare', {});
		await expect(nextAndTick('workingClass:useHealthcare')).rejects.toThrow(/hasAvailableHealthcareWorker/);
	});
});

describe('createUseEducation', () => {
	test('condition:hasEducation', async () => {
		addInput('workingClass:useEducation', {
			workerId: 0,
			type: CompanyWorkerTypeSchema.enum.healthcare,
		});
		await expect(nextAndTick('workingClass:useEducation')).rejects.toThrow(/hasEducation/);
	});
	test('validateInput:hasAvailableWorkers', async () => {
		wc.data.resources.education.add(5);
		wc.data.availableWorkers.healthcare = 0;
		addInput('workingClass:useEducation', {
			workerId: 0,
			type: CompanyWorkerTypeSchema.enum.healthcare,
		});
		await expect(nextAndTick('workingClass:useEducation')).rejects.toThrow(/hasAvailableWorkers/);
	});
	test('validateInput:skilledWorkerType', async () => {
		wc.data.resources.education.add(5);
		wc.data.workers.push({
			id: 0,
			type: 'healthcare',
			role: 'workingClass',
			company: null,
			committed: false,
		});
		addInput('workingClass:useEducation', {
			workerId: 0,
			type: WorkerTypeEnum.unskilled,
		});
		await expect(nextAndTick('workingClass:useEducation')).rejects.toThrow(/skilledWorkerType/);
	});
	test('validateInput:workerCanRemainAssigned', async () => {
		const card = createTestCompanyCard({
			id: 'c-skilled-food',
			workers: [{ roles: ['workingClass'], type: 'food' }],
		});
		cap.data.companyDeck = new Deck('test:capitalist companies', [card]);
		cap.data.companies.push({ id: card.id, workers: [], wages: 'l1' });
		wc.data.resources.education.add(5);
		const [workerId] = addWorkers(1, { type: WorkerTypeEnum.food, committed: false, company: null });
		game.assignWorkers([{ target: 'company', companyId: card.id, workerId }]);
		addInput('workingClass:useEducation', {
			workerId,
			type: WorkerTypeEnum.healthcare,
		});
		await expect(nextAndTick('workingClass:useEducation')).rejects.toThrow(/workerCanRemainAssigned/);
	});
	test('run', async () => {
		wc.data.resources.education.add(5);
		wc.data.workers.push({
			id: 0,
			type: 'unskilled',
			role: 'workingClass',
			company: null,
			committed: false,
		});
		addInput('workingClass:useEducation', {
			workerId: 0,
			type: CompanyWorkerTypeSchema.enum.healthcare,
		});
		await nextAndTick('workingClass:useEducation');
		expect(wc.data.resources.education.value).toEqual(2);
		expect(wc.data.score).toEqual(1);
		expect(wc.data.workers).toHaveLength(1);
		expect(wc.data.workers[0].type).toEqual(CompanyWorkerTypeSchema.enum.healthcare);
		expect(wc.data.availableWorkers.unskilled).toEqual(11);
		expect(wc.data.availableWorkers.healthcare).toEqual(9);
	});
	test('run - skilled worker retarget returns previous type to supply', async () => {
		const card = createTestCompanyCard({
			id: 'c-unskilled-slot',
			workers: [{ roles: ['workingClass'], type: 'unskilled' }],
		});
		cap.data.companyDeck = new Deck('test:capitalist companies', [card]);
		cap.data.companies.push({ id: card.id, workers: [], wages: 'l1' });
		wc.data.resources.education.add(5);
		const [workerId] = addWorkers(1, { type: WorkerTypeEnum.healthcare, committed: false, company: null });
		game.assignWorkers([{ target: 'company', companyId: card.id, workerId }]);
		addInput('workingClass:useEducation', {
			workerId,
			type: WorkerTypeEnum.food,
		});
		await nextAndTick('workingClass:useEducation');
		expect(wc.worker(workerId).type).toEqual(WorkerTypeEnum.food);
		expect(wc.worker(workerId).company).toEqual(card.id);
		expect(wc.data.availableWorkers.healthcare).toEqual(11);
		expect(wc.data.availableWorkers.food).toEqual(9);
		expect(wc.data.availableWorkers.unskilled).toEqual(10);
	});
});

describe('createUseLuxury', () => {
	test('condition:hasLuxury', async () => {
		await expect(nextAndTick('workingClass:useLuxury')).rejects.toThrow(/hasLuxury/);
	});
	test('run', async () => {
		wc.data.resources.luxury.add(5);
		await nextAndTick('workingClass:useLuxury');
		expect(wc.data.resources.luxury.value).toEqual(2);
		expect(wc.data.score).toEqual(1);
	});
});

describe('createAdjustPrices', () => {
	test('run', async () => {
		game.data.board.policies.laborMarket = 1;
		addInput('capitalist:adjustPrices', { education: 2 });
		await nextAndTick('capitalist:adjustPrices');
		expect(cap.data.priceLevels.education).toEqual(2);
	});
});

describe('createAdjustWages', () => {
	test('condition:minWage', async () => {
		game.data.board.policies.laborMarket = 0;
		addInput('capitalist:adjustWages', [{ companyId: 'c-food', wages: 'l2' }]);
		await expect(nextAndTick('capitalist:adjustWages')).rejects.toThrow(/minWage/);
	});
	test('validateInput:noCommittedWorkersOnLowerWage', async () => {
		game.data.board.policies.laborMarket = 2;
		const company = cap.company('c-food');
		const workers = addWorkers(3, { committed: false, company: null });
		game.assignWorkers(workers.map(workerId => ({ target: 'company', companyId: company.id, workerId })));
		company.wages = 'l3';
		addInput('capitalist:adjustWages', [{ companyId: company.id, wages: 'l2' }]);

		await expect(nextAndTick('capitalist:adjustWages')).rejects.toThrow(/noCommittedWorkersOnLowerWage/);
	});
	test('run', async () => {
		const company = cap.company('c-food');
		const workers = addWorkers(3, { committed: false, company: null });
		game.assignWorkers(workers.map(workerId => ({ target: 'company', companyId: company.id, workerId })));
		eachWorker(workers, worker => {
			worker.committed = false;
		});
		company.wages = 'l1';
		addInput('capitalist:adjustWages', [{ companyId: company.id, wages: 'l2' }]);
		await nextAndTick('capitalist:adjustWages');
		expect(company.wages).toEqual('l2');
		for (const workerId of workers) expect(wc.worker(workerId).committed).toBe(true);
	});
});

describe('createSwapWorkers', () => {
	const setupSwapCompany = (slotType: 'unskilled' | 'food' = 'unskilled') => {
		const card = createTestCompanyCard({
			id: `c-swap-${slotType}`,
			workers: [{ roles: [RoleEnum.workingClass], type: slotType }],
		});
		cap.data.companyDeck = new Deck('test:capitalist companies', [card]);
		cap.data.companies.push({ id: card.id, workers: [], wages: 'l1' });
		const [employedWorker] = addWorkers(1, { type: WorkerTypeEnum.food, committed: false, company: null });
		const [unemployedWorker] = addWorkers(1, { type: WorkerTypeEnum.unskilled, committed: false, company: null });
		game.assignWorkers([{ target: 'company', companyId: card.id, workerId: employedWorker }]);
		return { card, employedWorker, unemployedWorker };
	};

	test('condition:hasUnemployedWorkers', async () => {
		addInput('workingClass:swapWorkers', [[0, 1]]);
		await expect(nextAndTick('workingClass:swapWorkers')).rejects.toThrow(/hasUnemployedWorkers/);
	});
	test('validateInput:employedSkilledInUnskilledSlot', async () => {
		const { employedWorker, unemployedWorker } = setupSwapCompany('food');
		addInput('workingClass:swapWorkers', [[employedWorker, unemployedWorker]]);
		await expect(nextAndTick('workingClass:swapWorkers')).rejects.toThrow(/employedSkilledInUnskilledSlot/);
	});
	test('run', async () => {
		const { card, employedWorker, unemployedWorker } = setupSwapCompany();
		addInput('workingClass:swapWorkers', [[employedWorker, unemployedWorker]]);
		await nextAndTick('workingClass:swapWorkers');

		expect(wc.worker(employedWorker).company).toEqual(null);
		expect(wc.worker(employedWorker).committed).toEqual(false);
		expect(wc.worker(unemployedWorker).company).toEqual(card.id);
		expect(wc.worker(unemployedWorker).committed).toEqual(true);
		expect(cap.company(card.id).workers).toEqual([unemployedWorker]);
	});
});

describe('createReceiveBenefits', () => {
	test('condition:only4Players', async () => {
		game.data.players.pop();
		await expect(nextAndTick('workingClass:receiveBenefits')).rejects.toThrow(/only4Players/);
	});
	test('condition:hasBenefits', async () => {
		await expect(nextAndTick('workingClass:receiveBenefits')).rejects.toThrow(/hasBenefits/);
	});
	test('run', async () => {
		expect(st.data.benefits.workingClass).toEqual([]);
		expect(st.data.score).toEqual(0);
		st.data.benefits.workingClass = [{ type: 'resource', resource: 'money', amount: 5 }];
		st.data.benefitTurns.workingClass = game.data.turn;
		await nextAndTick('workingClass:receiveBenefits');
		expect(st.data.benefits.workingClass).toEqual([]);
		expect(st.data.benefitTurns.workingClass).toBe(null);
		expect(wc.data.resources.money.value).toEqual(5);
		expect(st.data.score).toEqual(1);
	});
});

describe('createApplyPoliticalPressure', () => {
	test('condition:hasCubes', async () => {
		wc.data.availableVotingCubes = 0;
		await expect(nextAndTick('workingClass:applyPoliticalPressure')).rejects.toThrow(/hasCubes/);
	});
	test('run', async () => {
		wc.data.availableVotingCubes = 2;
		expect(game.data.board.votingCubeBag.workingClass).toEqual(8);
		await nextAndTick('workingClass:applyPoliticalPressure');
		expect(wc.data.availableVotingCubes).toEqual(0);
		expect(game.data.board.votingCubeBag.workingClass).toEqual(10);
		wc.data.availableVotingCubes = 10;
		await nextAndTick('workingClass:applyPoliticalPressure');
		expect(wc.data.availableVotingCubes).toEqual(7);
		expect(game.data.board.votingCubeBag.workingClass).toEqual(13);
	});
});

describe('createAssignWorkers', () => {
	test('run', async () => {
		const workers = addWorkers(3, { committed: false, company: null });
		addInput('workingClass:assignWorkers', [
			{ target: 'company', companyId: cap.data.companies[0].id, workerId: workers[0] },
			{ target: 'company', companyId: cap.data.companies[0].id, workerId: workers[1] },
			{ target: 'company', companyId: cap.data.companies[0].id, workerId: workers[2] },
		]);
		await nextAndTick('workingClass:assignWorkers');
		for (const workerId of workers) {
			expect(wc.worker(workerId).company).toEqual(cap.data.companies[0].id);
			expect(wc.worker(workerId).committed).toEqual(true);
		}
	});
});

describe('createBuyGoodsAndServices', () => {
	test('run', async () => {
		game.data.board.policies.foreignTrade = 2;
		wc.data.resources.money.add(100);
		cap.data.resources.luxury.add(10);
		addInput('workingClass:buyGoodsAndServices', [
			{ resource: 'luxury', count: 1, source: 'foreign-market' },
			{ resource: 'luxury', count: 3, source: 'capitalist' },
		]);
		await nextAndTick('workingClass:buyGoodsAndServices');

		expect(wc.data.resources.luxury.value).toEqual(4);
		expect(wc.data.resources.money.value).toEqual(79);

		expect(cap.data.resources.luxury.value).toEqual(7);
		expect(cap.data.resources.money.value).toEqual(15);

		expect(st.data.resources.money.value).toEqual(0);
	});
	test('buys from Middle Class produced storage', async () => {
		wc.data.resources.money.add(100);
		mc.data.producedResources.healthcare.add(3);
		addInput('workingClass:buyGoodsAndServices', [{ resource: 'healthcare', count: 2, source: 'middleClass' }]);
		await nextAndTick('workingClass:buyGoodsAndServices');

		expect(wc.data.resources.healthcare.value).toBe(2);
		expect(wc.data.resources.money.value).toBe(90);
		expect(mc.data.producedResources.healthcare.value).toBe(1);
		expect(mc.data.resources.healthcare.value).toBe(0);
		expect(mc.data.resources.money.value).toBe(10);
	});
	test('lets the Middle Class buy from its own produced storage without money', async () => {
		mc.data.resources.money.add(20);
		mc.data.producedResources.education.add(3);
		addInput('middleClass:buyGoodsAndServices', [{ resource: 'education', count: 2, source: 'middleClass' }]);
		await nextAndTick('middleClass:buyGoodsAndServices');

		expect(mc.data.producedResources.education.value).toBe(1);
		expect(mc.data.resources.education.value).toBe(2);
		expect(mc.data.resources.money.value).toBe(20);
	});
	test('validateInput:sourceSellsResource', async () => {
		wc.data.resources.money.add(100);
		addInput('workingClass:buyGoodsAndServices', [{ resource: 'healthcare', count: 1, source: 'foreign-market' }]);
		await expect(nextAndTick('workingClass:buyGoodsAndServices')).rejects.toThrow(/sourceSellsResource/);
	});
	test('validateInput:sourceAvailable', async () => {
		wc.data.resources.money.add(100);
		mc.data.producedResources.luxury.add(1);
		addInput('workingClass:buyGoodsAndServices', [{ resource: 'luxury', count: 2, source: 'middleClass' }]);
		await expect(nextAndTick('workingClass:buyGoodsAndServices')).rejects.toThrow(/sourceAvailable/);
	});
	test('validateInput:sourceLimit aggregates duplicate sources', async () => {
		wc.data.resources.money.add(1000);
		cap.data.resources.luxury.add(20);
		addInput('workingClass:buyGoodsAndServices', [
			{ resource: 'luxury', count: wc.getPopulation(), source: 'capitalist' },
			{ resource: 'luxury', count: 1, source: 'capitalist' },
		]);
		await expect(nextAndTick('workingClass:buyGoodsAndServices')).rejects.toThrow(/sourceLimit/);
	});
	test('validateInput:hasMoney', async () => {
		cap.data.resources.luxury.add(10);
		addInput('workingClass:buyGoodsAndServices', [{ resource: 'luxury', count: 1, source: 'capitalist' }]);
		await expect(nextAndTick('workingClass:buyGoodsAndServices')).rejects.toThrow(/hasMoney/);
	});
});

describe('createBuildCompany', () => {
	test('condition:hasSpace', async () => {
		cap.data.companies = Array.from({ length: 12 }, (_, i) => ({
			id: `company-${i}`,
			workers: [],
			wages: 'l1',
		}));
		addInput('capitalist:buildCompany', { companyId: 'c-market-1', workers: [] });
		await expect(nextAndTick('capitalist:buildCompany')).rejects.toThrow(/hasSpace/);
	});
	test('condition:hasMarket', async () => {
		cap.data.companyMarket = [];
		addInput('capitalist:buildCompany', { companyId: 'c-market-1', workers: [] });
		await expect(nextAndTick('capitalist:buildCompany')).rejects.toThrow(/hasMarket/);
	});
	test('validateInput:inMarket', async () => {
		cap.data.companyMarket = ['c-market-1'];
		addInput('capitalist:buildCompany', { companyId: 'c-market-2', workers: [] });
		await expect(nextAndTick('capitalist:buildCompany')).rejects.toThrow(/inMarket/);
	});
	test('validateInput:middleClassRequiredWorkers', async () => {
		const card = createTestCompanyCard({
			id: 'm-required-worker',
			workers: [{ roles: [RoleEnum.middleClass], type: WorkerTypeEnum.food }],
		});
		mc.data.companyDeck = new Deck('test:middleClass companies', [card]);
		mc.data.companyMarket = [card.id];
		mc.data.resources.money.add(100);
		addInput('middleClass:buildCompany', { companyId: card.id, workers: [] });
		await expect(nextAndTick('middleClass:buildCompany')).rejects.toThrow(/middleClassRequiredWorkers/);
	});
	test('run - middleClass required worker', async () => {
		const card = createTestCompanyCard({
			id: 'm-required-worker',
			workers: [{ roles: [RoleEnum.middleClass], type: WorkerTypeEnum.food }],
		});
		mc.data.companyDeck = new Deck('test:middleClass companies', [card]);
		mc.data.companyMarket = [card.id];
		mc.data.resources.money.add(100);
		const [workerId] = addWorkers(1, {
			role: RoleEnum.middleClass,
			type: WorkerTypeEnum.food,
			committed: false,
			company: null,
		});
		addInput('middleClass:buildCompany', { companyId: card.id, workers: [workerId] });
		await nextAndTick('middleClass:buildCompany');
		expect(mc.worker(workerId).company).toEqual(card.id);
		expect(_.last(mc.data.companies)!.workers).toEqual([workerId]);
	});
	test('validateInput:singleWorkerClass', async () => {
		const card = createTestCompanyCard({
			id: 'c-two-workers',
			workers: [
				{ roles: [RoleEnum.workingClass, RoleEnum.middleClass], type: WorkerTypeEnum.unskilled },
				{ roles: [RoleEnum.workingClass, RoleEnum.middleClass], type: WorkerTypeEnum.unskilled },
			],
		});
		cap.data.companyDeck = new Deck('test:capitalist companies', [card]);
		cap.data.companyMarket = [card.id];
		cap.data.resources.money.add(100);
		const [workingWorker] = addWorkers(1, { type: WorkerTypeEnum.unskilled, committed: false, company: null });
		const [middleWorker] = addWorkers(1, {
			role: RoleEnum.middleClass,
			type: WorkerTypeEnum.unskilled,
			committed: false,
			company: null,
		});
		addInput('capitalist:buildCompany', { companyId: card.id, workers: [workingWorker, middleWorker] });
		await expect(nextAndTick('capitalist:buildCompany')).rejects.toThrow(/singleWorkerClass/);
	});
	test('validateInput:buildWorkersUnemployed', async () => {
		const card = createTestCompanyCard({
			id: 'c-one-worker',
			workers: [{ roles: [RoleEnum.workingClass, RoleEnum.middleClass], type: WorkerTypeEnum.unskilled }],
		});
		cap.data.companyDeck = new Deck('test:capitalist companies', [card]);
		cap.data.companyMarket = [card.id];
		cap.data.resources.money.add(100);
		const [workerId] = addWorkers(1, {
			type: WorkerTypeEnum.unskilled,
			committed: false,
			company: cap.data.companies[0].id,
		});
		addInput('capitalist:buildCompany', { companyId: card.id, workers: [workerId] });
		await expect(nextAndTick('capitalist:buildCompany')).rejects.toThrow(/buildWorkersUnemployed/);
	});
	test('validateInput:unskilledWorkerPriority', async () => {
		const card = createTestCompanyCard({
			id: 'c-one-worker',
			workers: [{ roles: [RoleEnum.workingClass, RoleEnum.middleClass], type: WorkerTypeEnum.unskilled }],
		});
		cap.data.companyDeck = new Deck('test:capitalist companies', [card]);
		cap.data.companyMarket = [card.id];
		cap.data.resources.money.add(100);
		const [skilledWorker] = addWorkers(1, { type: WorkerTypeEnum.food, committed: false, company: null });
		addWorkers(1, { type: WorkerTypeEnum.unskilled, committed: false, company: null });
		addInput('capitalist:buildCompany', { companyId: card.id, workers: [skilledWorker] });
		await expect(nextAndTick('capitalist:buildCompany')).rejects.toThrow(/unskilledWorkerPriority/);
	});
	test('run - skilled worker may fill unskilled slot when no unskilled worker is available', async () => {
		const card = createTestCompanyCard({
			id: 'c-one-worker',
			workers: [{ roles: [RoleEnum.workingClass, RoleEnum.middleClass], type: WorkerTypeEnum.unskilled }],
		});
		cap.data.companyDeck = new Deck('test:capitalist companies', [card]);
		cap.data.companyMarket = [card.id];
		cap.data.resources.money.add(100);
		const [skilledWorker] = addWorkers(1, { type: WorkerTypeEnum.food, committed: false, company: null });
		addInput('capitalist:buildCompany', { companyId: card.id, workers: [skilledWorker] });
		await nextAndTick('capitalist:buildCompany');
		expect(wc.worker(skilledWorker).company).toEqual(card.id);
		expect(_.last(cap.data.companies)!.workers).toEqual([skilledWorker]);
	});
	test('run', async () => {
		cap.data.resources.money.add(100);
		game.data.board.policies.laborMarket = 2;
		const workers = addWorkers(3, { committed: false, company: null });
		addInput('capitalist:buildCompany', { companyId: 'c-market-1', workers });
		await nextAndTick('capitalist:buildCompany');
		expect(cap.data.resources.money.value).toEqual(90);
		const company = _.last(cap.data.companies)!;
		expect(company.id).toEqual('c-market-1');
		expect(company.wages).toEqual('l1');
		expect(company.workers).toEqual(workers);
		eachWorker(workers, w => {
			expect(w.company).toEqual(company.id);
			expect(w.committed).toEqual(true);
		});
	});
});

describe('createSellCompany', () => {
	test('condition:hasCompany', async () => {
		cap.data.companies = [];
		await expect(nextAndTick('capitalist:sellCompany')).rejects.toThrow(/hasCompany/);
	});
	test('run', async () => {
		const toSell = cap.data.companies[0];
		const workers = addWorkers(2, { company: toSell.id });
		toSell.workers = workers;
		toSell.automationToken = true;
		cap.data.automationTokens = 0;
		addInput('capitalist:sellCompany', toSell.id);
		await nextAndTick('capitalist:sellCompany');
		expect(cap.data.resources.money.value).toEqual(10);
		expect(cap.data.companies).toHaveLength(1);
		expect(cap.data.companies[0].id).not.toEqual(toSell.id);
		expect(cap.data.automationTokens).toEqual(1);
		eachWorker(workers, w => {
			expect(w.company).toEqual(null);
		});
	});
});

describe('createSellForeignMarketCard', () => {
	test('validateInput:hasSale', async () => {
		addInput('capitalist:sellToForeignMarket', {
			food: [false, false],
			luxury: [false, false],
			healthcare: [false, false],
			education: [false, false],
		});
		await expect(nextAndTick('capitalist:sellToForeignMarket')).rejects.toThrow(/hasSale/);
	});

	test('validateInput:hasResources', async () => {
		addInput('capitalist:sellToForeignMarket', {
			food: [false, true],
			luxury: [false, false],
			healthcare: [false, false],
			education: [false, false],
		});
		await expect(nextAndTick('capitalist:sellToForeignMarket')).rejects.toThrow(/hasResources/);
	});

	test('run', async () => {
		cap.data.resources.food.add(10);
		cap.data.resources.luxury.add(10);
		cap.data.resources.healthcare.add(10);
		cap.data.resources.education.add(10);
		addInput('capitalist:sellToForeignMarket', {
			food: [true, false],
			luxury: [true, true],
			healthcare: [false, false],
			education: [false, true],
		});
		await nextAndTick('capitalist:sellToForeignMarket');
		expect(cap.data.resources.food.value).toEqual(9);
		expect(cap.data.resources.luxury.value).toEqual(4);
		expect(cap.data.resources.healthcare.value).toEqual(10);
		expect(cap.data.resources.education.value).toEqual(5);
		expect(cap.data.resources.money.value).toEqual(1 + 11 + 0 + 10);
	});
	test('run - middleClass', async () => {
		mc.data.producedResources.food.add(10);
		mc.data.producedResources.luxury.add(10);
		mc.data.producedResources.healthcare.add(10);
		mc.data.producedResources.education.add(10);
		addInput('middleClass:sellToForeignMarket', {
			food: [true, false],
			luxury: [true, true],
			healthcare: [false, false],
			education: [false, true],
		});
		await nextAndTick('middleClass:sellToForeignMarket');
		expect(mc.data.producedResources.food.value).toEqual(9);
		expect(mc.data.producedResources.luxury.value).toEqual(4);
		expect(mc.data.producedResources.healthcare.value).toEqual(10);
		expect(mc.data.producedResources.education.value).toEqual(5);
		expect(mc.data.resources.money.value).toEqual(1 + 11 + 0 + 10);
	});
});
