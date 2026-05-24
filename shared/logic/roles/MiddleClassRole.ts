import _ from 'lodash';

import {
	type Company,
	type CompanyCard,
	CompanyIdSchema,
	type CompanyTradeableResource,
	type CompanyWorker,
	type CompanyWorkerType,
	WorkerTypeEnum,
	ResourceEnumSchema,
	type ResourcePriceLevel,
	RoleEnum,
	type RoleNameNoWorkingClass,
	type TradeableResource,
} from '../types';
import createAction from '../utils/createAction';
import AbstractRole, { type BaseData } from './AbstractRole';
import {
	createAdjustPrices,
	createAdjustWages,
	createApplyPoliticalPressure,
	createAssignWorkers,
	createBuildCompany,
	createBuyGoodsAndServices,
	createPass,
	createPayLoan,
	createProposeBill,
	createReceiveBenefits,
	createSellCompany,
	createSellToForeignMarket,
	createSkip,
	createSwapWorkers,
	createUseEducation,
	createUseHealthcare,
	createUseLuxury,
} from './commonActions';
import {
	createCompany,
	createGetPopulation,
	createIncreaseProsperity,
	createNewWorker,
	createWorker,
} from './commonMethods';
import Deck from '../cards/Deck';
import { middleClassCompanies } from '../cards/companyCards';
import ResourceManager from '../utils/ResourceManager';

import type Game from '../Game';

const skilledWorkerTypes = [
	WorkerTypeEnum.food,
	WorkerTypeEnum.healthcare,
	WorkerTypeEnum.education,
	WorkerTypeEnum.luxury,
	WorkerTypeEnum.influence,
] as const;

type SkilledWorkerType = (typeof skilledWorkerTypes)[number];

interface MiddleClassData extends BaseData {
	/**
	 * multiple prosperity levels can have the same value, thus needing to store an index and a mapping
	 * use .getProsperityValue() to get the actual amount
	 */
	prosperityIndex: ResourceManager;
	availableVotingCubes: number;
	workers: CompanyWorker[];
	availableWorkers: Record<CompanyWorkerType, number>;
	producedResources: Record<TradeableResource, ResourceManager>;
	priceLevels: Record<TradeableResource, ResourcePriceLevel>;
	storage: Partial<Record<TradeableResource, boolean>>;
	companyDeck: Deck<CompanyCard[]>;
	/** built companies */
	companies: Company[];
	/** which companies are available to purchase */
	companyMarket: Company['id'][];
	choosableSkilledWorkerId: CompanyWorker['id'] | null;
	marketRefreshAvailable: boolean;
}

export default class MiddleClassRole extends AbstractRole<typeof RoleEnum.middleClass, MiddleClassData> {
	readonly id = RoleEnum.middleClass;
	data: MiddleClassData;

	public readonly prosperityValues: ReadonlyArray<number> = [0, 1, 2, 3, 4, 5, 5, 6, 6, 7, 7];

	constructor(game: Game) {
		super(game);
		this.data = {
			...this.createBaseState(),
			prosperityIndex: new ResourceManager({
				name: 'middleClass:prosperityIndex',
				value: 0,
				min: 0,
				max: this.prosperityValues.length - 1,
				limitBehavior: 'clamp',
			}),
			companyDeck: new Deck('middleClass companies', middleClassCompanies),
			companies: [],
			companyMarket: [],
			producedResources: {
				food: new ResourceManager({ name: 'middleClass:producedResources:food' }),
				healthcare: new ResourceManager({ name: 'middleClass:producedResources:food' }),
				education: new ResourceManager({ name: 'middleClass:producedResources:food' }),
				luxury: new ResourceManager({ name: 'middleClass:producedResources:food' }),
			},
			availableVotingCubes: 25,
			workers: [],
			availableWorkers: {
				influence: 0,
				food: 0,
				healthcare: 0,
				education: 0,
				luxury: 0,
				unskilled: 0,
			},
			priceLevels: {
				food: 0,
				healthcare: 0,
				education: 0,
				luxury: 0,
			},
			storage: {},
			choosableSkilledWorkerId: null,
			marketRefreshAvailable: false,
		};
	}

	company = createCompany(this);
	worker = createWorker(this);
	increaseProsperity = createIncreaseProsperity(this);
	getPopulation = createGetPopulation(this);
	newWorker = createNewWorker(this);

	setupBoard() {
		this.data.resources.money.add(40);
		this.data.resources.influence.add(1);
		this.data.resources.food.add(1);
		this.data.resources.healthcare.add(1);
		this.data.actionDeck.shuffle();
		this.refillActionHand();
		this.data.availableWorkers = {
			influence: 10,
			food: 10,
			healthcare: 10,
			education: 10,
			luxury: 10,
			unskilled: 40,
		};
		this.data.priceLevels = {
			food: 1,
			healthcare: 1,
			education: 1,
			luxury: 1,
		};

		this.data.companyDeck.shuffle();

		const draw = (id: string) => {
			this.data.companyDeck.drawById(id);
			return id;
		};

		this.data.companies = [
			{
				id: draw('m-convenience-store-1'),
				workers: [this.newWorker('food')],
				wages: this.game.getWageId(),
			},
			{
				id: draw('m-doctors-office-2'),
				workers: [this.newWorker('healthcare')],
				wages: this.game.getWageId(),
			},
		];
		for (const company of this.data.companies) {
			for (const workerId of company.workers) this.worker(workerId).company = company.id;
		}

		this.data.companyMarket = [
			this.data.companyDeck.draw().id,
			this.data.companyDeck.draw().id,
			this.data.companyDeck.draw().id,
		];

		const fillCompany = (role: RoleNameNoWorkingClass, id: string) => {
			const target = this.game.data.roles[role];
			target.company(id).workers = target.data.companyDeck.getOriginalCard(id).workers.map(w => {
				const workerId = this.newWorker(w.type);
				this.worker(workerId).company = id;
				return workerId;
			});
		};

		fillCompany(RoleEnum.state, 's-technical-university-1');
		fillCompany(RoleEnum.capitalist, 'c-shopping-mall-2');

		this.createChoosableSkilledWorker();

		this.game.drawImmigrationCard(this.id);
		this.game.drawImmigrationCard(this.id);
	}

	setupRound(): void {
		this.data.resources.money.remove(this.data.resources.money.loans * 5, { canTakeLoans: true });
		this.data.prosperityIndex.remove(2);
		this.refillActionHand();
		this.refillCompanyMarket();
		this.data.marketRefreshAvailable = true;
		this.newWorker('unskilled');
		this.createChoosableSkilledWorker();
		for (let i = 0; i < this.game.getPolicy('immigration'); ++i) {
			this.game.drawImmigrationCard(this.id);
		}
	}

	refreshCompanyMarket(discardIds: Company['id'][]) {
		if (!this.data.marketRefreshAvailable) throw new Error('middleClass: market refresh already used');
		const uniqueIds = new Set(discardIds);
		if (uniqueIds.size !== discardIds.length) throw new Error('middleClass: duplicate market refresh cards');
		if (discardIds.some(id => !this.data.companyMarket.includes(id)))
			throw new Error('middleClass: card not in market');
		this.data.companyMarket = this.data.companyMarket.filter(id => !uniqueIds.has(id));
		this.refillCompanyMarket();
		this.data.marketRefreshAvailable = false;
	}

	private refillCompanyMarket() {
		for (let i = this.data.companyMarket.length; i < 3; ++i) {
			if (!this.data.companyDeck.size) {
				this.data.companyDeck = this.data.companyDeck.clone();
				this.data.companyDeck.shuffle();
			}
			const card = this.data.companyDeck.draw();
			this.data.companyMarket.push(card.id);
		}
	}

	createChoosableSkilledWorker() {
		const workerId = this.newWorker(this.recommendSkilledWorkerType());
		this.data.choosableSkilledWorkerId = workerId;
		return workerId;
	}

	recommendSkilledWorkerType() {
		const demand = Object.fromEntries(skilledWorkerTypes.map(resource => [resource, 0])) as Record<
			SkilledWorkerType,
			number
		>;
		for (const companyId of this.data.companyMarket) {
			const def = this.game.getCompanyDefinition(companyId);
			for (const slot of def.workers) {
				if (!slot.roles.includes(RoleEnum.middleClass) || slot.type === WorkerTypeEnum.unskilled) continue;
				demand[slot.type] += 1;
			}
		}
		const [type] = Object.entries(demand)
			.filter(([workerType]) => this.data.availableWorkers[workerType as CompanyWorkerType] > 0)
			.toSorted(
				([typeA, countA], [typeB, countB]) =>
					countB - countA ||
					this.data.availableWorkers[typeB as CompanyWorkerType] -
						this.data.availableWorkers[typeA as CompanyWorkerType] ||
					typeA.localeCompare(typeB),
			)[0] ?? [WorkerTypeEnum.food];
		return type as CompanyWorkerType;
	}

	chooseSkilledWorker(type: CompanyWorkerType) {
		if (!skilledWorkerTypes.includes(type as SkilledWorkerType))
			throw new Error('middleClass: setup worker must be skilled');
		const workerId = this.data.choosableSkilledWorkerId;
		if (!workerId) throw new Error('middleClass: no setup worker to choose');
		const worker = this.worker(workerId);
		if (worker.company || worker.union || worker.committed)
			throw new Error('middleClass: setup worker is already assigned');
		if (worker.type === type) return worker;
		if (this.data.availableWorkers[type] <= 0) throw new Error(`middleClass: no ${type} workers available`);
		++this.data.availableWorkers[worker.type];
		--this.data.availableWorkers[type];
		worker.type = type;
		return worker;
	}

	getPrice(resource: TradeableResource) {
		return {
			food: [9, 12, 15],
			healthcare: [5, 8, 10],
			education: [5, 8, 10],
			luxury: [5, 8, 10],
		}[resource][this.data.priceLevels[resource]];
	}

	produce(resource: CompanyTradeableResource, count: number) {
		if (resource === ResourceEnumSchema.enum.influence) {
			this.data.resources[resource].add(count);
		} else {
			const capacity = 8 + (this.data.storage[resource] ? 8 : 0);
			const available = Math.max(0, capacity - this.data.producedResources[resource].value);
			this.data.producedResources[resource].add(Math.min(count, available));
		}
	}

	getProsperityValue() {
		return this.prosperityValues[this.data.prosperityIndex.value];
	}

	basicActions = {
		...createPass(this),
		...createProposeBill(this),
		...createAssignWorkers(this),
		...createBuildCompany(this),
		...createSellCompany(this),
		...createSellToForeignMarket(this),
		...createBuyGoodsAndServices(this),
		/** co with non-committed WC (+ non-committed WC) workers → commit + produce (+ pay WC) */
		extraShift: createAction({
			playerInputSchema: CompanyIdSchema,
			run: companyId => {
				const { company } = this.game.getCompanyById(companyId);
				const uncommittedWorkingClassWorker = company.workers.find(w => {
					const { worker, roleName } = this.game.getWorkerById(w);
					return roleName === RoleEnum.workingClass && !worker.committed;
				});
				const def = this.game.getCompanyDefinition(companyId);
				const wages = def.wages[company.wages];
				const produce = (count: number) => this.produce(def.industry, count);
				produce(def.production);
				if (uncommittedWorkingClassWorker) {
					this.data.resources.money.remove(wages);
					this.game.data.roles[RoleEnum.workingClass].data.resources.money.add(wages);
					produce(def.productionFromOptionalWorkers || 0);
				}
				for (const id of company.workers) {
					this.game.getWorkerById(id).worker.committed = true;
				}
			},
		}),
		...createApplyPoliticalPressure(this),
	};

	freeActions = {
		...createSkip(this),
		...createUseHealthcare(this),
		...createUseEducation(this),
		...createUseLuxury(this),
		...createAdjustPrices(this),
		...createAdjustWages(this),
		...createSwapWorkers(this),
		...createReceiveBenefits(this),
		...createPayLoan(this),
	};
}
