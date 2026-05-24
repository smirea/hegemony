import { createGameUtils } from 'shared/logic/__tests__/testUtils';
import { beforeEach, describe, expect, test } from 'vitest';
import { WorkerTypeEnum, type CompanyWorkerType } from 'shared/logic/types';

import type Game from 'shared/logic/Game';
import type MiddleClassRole from '../MiddleClassRole';
import type WorkingClassRole from '../WorkingClassRole';

const { initGame, addInput, nextAndTick, addWorkers, eachWorker, assignWorkers } = createGameUtils();

let mc: MiddleClassRole;
let wc: WorkingClassRole;
let game: Game;

beforeEach(async () => {
	game = await initGame();
	mc = game.data.roles.middleClass;
	wc = game.data.roles.workingClass;
});

describe.skip('setupBoard', () => {
	// todo
});

describe('setupRound', () => {
	beforeEach(async () => {
		game = await initGame(undefined, { setupBoard: false, mockDefaultSetup: false });
		mc = game.data.roles.middleClass;
	});
	test('sets up market', () => {
		expect(mc.data.companyMarket.length).toBe(0);
		mc.setupRound();
		expect(mc.data.companyMarket.length).toBe(3);
	});
	test('only redraws empty slots', () => {
		mc.setupRound();
		mc.data.companyMarket.shift();
		mc.setupRound();
		expect(mc.data.companyDeck.size).toBe(1);
		expect(mc.data.companyMarket.length).toBe(3);
		expect(mc.data.companyMarket).toEqual(['m-influence', 'm-market-1', 'm-market-2']);
	});

	test('tracks the chosen skilled worker for the round', () => {
		mc.setupRound();
		const workerId = mc.data.choosableSkilledWorkerId;
		expect(workerId).toBeTypeOf('number');
		const worker = mc.worker(workerId!);
		const previousType = worker.type;
		const targetType: CompanyWorkerType =
			previousType === WorkerTypeEnum.education ? WorkerTypeEnum.luxury : WorkerTypeEnum.education;
		const previousAvailable = mc.data.availableWorkers[previousType];
		const targetAvailable = mc.data.availableWorkers[targetType];

		mc.chooseSkilledWorker(targetType);

		expect(worker.type).toBe(targetType);
		expect(worker.company).toBe(null);
		expect(mc.data.availableWorkers[previousType]).toBe(previousAvailable + 1);
		expect(mc.data.availableWorkers[targetType]).toBe(targetAvailable - 1);
	});

	test('refreshes selected market cards once per round', () => {
		mc.setupRound();
		const [keep, ...discard] = mc.data.companyMarket;

		mc.refreshCompanyMarket(discard);

		expect(mc.data.companyMarket).toHaveLength(3);
		expect(mc.data.companyMarket).toContain(keep);
		expect(mc.data.companyMarket.some(id => discard.includes(id))).toBe(false);
		expect(mc.data.marketRefreshAvailable).toBe(false);
		expect(() => mc.refreshCompanyMarket([keep])).toThrow(/already used/);
	});
});

describe('getPrice', () => {
	test('food', () => {
		mc.data.priceLevels.food = 0;
		expect(mc.getPrice('food')).toBe(9);
		mc.data.priceLevels.food = 1;
		expect(mc.getPrice('food')).toBe(12);
		mc.data.priceLevels.food = 2;
		expect(mc.getPrice('food')).toBe(15);
	});
	test('healthcare', () => {
		mc.data.priceLevels.healthcare = 0;
		expect(mc.getPrice('healthcare')).toBe(5);
		mc.data.priceLevels.healthcare = 1;
		expect(mc.getPrice('healthcare')).toBe(8);
		mc.data.priceLevels.healthcare = 2;
		expect(mc.getPrice('healthcare')).toBe(10);
	});
	test('education', () => {
		mc.data.priceLevels.education = 0;
		expect(mc.getPrice('education')).toBe(5);
		mc.data.priceLevels.education = 1;
		expect(mc.getPrice('education')).toBe(8);
		mc.data.priceLevels.education = 2;
		expect(mc.getPrice('education')).toBe(10);
	});
	test('luxury', () => {
		mc.data.priceLevels.luxury = 0;
		expect(mc.getPrice('luxury')).toBe(5);
		mc.data.priceLevels.luxury = 1;
		expect(mc.getPrice('luxury')).toBe(8);
		mc.data.priceLevels.luxury = 2;
		expect(mc.getPrice('luxury')).toBe(10);
	});
});

describe('produce', () => {
	test('food', () => {
		mc.produce('food', 1);
		expect(mc.data.resources.food.value).toBe(0);
		expect(mc.data.producedResources.food.value).toBe(1);
	});
	test('caps stored goods at board capacity', () => {
		mc.produce('food', 20);
		expect(mc.data.producedResources.food.value).toBe(8);
		mc.data.storage.food = true;
		mc.produce('food', 20);
		expect(mc.data.producedResources.food.value).toBe(16);
	});
	test('influence', () => {
		mc.produce('influence', 1);
		expect(mc.data.resources.influence.value).toBe(1);
	});
});

describe('basicActions', () => {
	describe('extraShift', () => {
		test('run - all middle class workers', async () => {
			const workers = addWorkers(2, { role: 'middleClass' });
			const company = mc.data.companies.find(c => c.id === 'm-food')!;
			assignWorkers(workers, company.id, { committed: false });
			addInput('middleClass:extraShift', company.id);
			await nextAndTick('middleClass:extraShift');
			expect(company.workers).toEqual(workers);
			eachWorker(workers, w => {
				expect(w.committed).toBe(true);
			});
			expect(mc.data.resources.money.value).toBe(0);
			expect(mc.data.producedResources.food.value).toBe(3);
			expect(wc.data.resources.money.value).toBe(0);
		});
		test('run - one working class worker', async () => {
			mc.data.resources.money.add(100);
			const company = mc.data.companies.find(c => c.id === 'm-influence')!;
			const mcw = addWorkers(1, { role: 'middleClass' });
			const wcw = addWorkers(1, { role: 'workingClass' });
			const workers = [...mcw, ...wcw];
			assignWorkers(workers, company.id, { committed: false });
			expect(company.workers).toEqual(workers);
			addInput('middleClass:extraShift', company.id);
			await nextAndTick('middleClass:extraShift');
			eachWorker(workers, w => {
				expect(w.committed).toBe(true);
			});
			expect(mc.data.resources.money.value).toBe(90);
			expect(mc.data.resources.influence.value).toBe(8);
			expect(wc.data.resources.money.value).toBe(10);
		});
		test('run - one working class worker, but committed', async () => {
			mc.data.resources.money.add(100);
			const company = mc.data.companies.find(c => c.id === 'm-influence')!;
			const mcw = addWorkers(1, { role: 'middleClass' });
			const wcw = addWorkers(1, { role: 'workingClass' });
			const workers = [...mcw, ...wcw];
			assignWorkers(workers, company.id, { committed: true });
			expect(company.workers).toEqual(workers);
			addInput('middleClass:extraShift', company.id);
			await nextAndTick('middleClass:extraShift');
			expect(mc.data.resources.money.value).toBe(100);
			expect(mc.data.resources.influence.value).toBe(5);
			expect(wc.data.resources.money.value).toBe(0);
		});
		test('run - influence', async () => {
			mc.data.resources.money.add(100);
			const company = mc.data.companies.find(c => c.id === 'm-influence')!;
			const mcw = addWorkers(1, { role: 'middleClass' });
			const wcw = addWorkers(1, { role: 'workingClass' });
			const workers = [...mcw, ...wcw];
			assignWorkers(workers, company.id, { committed: false });
			expect(company.workers).toEqual(workers);
			addInput('middleClass:extraShift', company.id);
			await nextAndTick('middleClass:extraShift');
			eachWorker(workers, w => {
				expect(w.committed).toBe(true);
			});
			expect(mc.data.resources.money.value).toBe(90);
			expect(mc.data.resources.influence.value).toBe(8);
			expect(wc.data.resources.money.value).toBe(10);
		});
	});
});
