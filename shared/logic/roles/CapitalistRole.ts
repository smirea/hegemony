import { z } from 'zod';
import _ from 'lodash';

import {
	BusinessDealIdSchema,
	type Company,
	type CompanyCard,
	CompanyIdSchema,
	ResourceEnum,
	type ResourcePriceLevel,
	RoleEnum,
	type RoleNameSchema,
	type TradeableResource,
	TradeableResourceSchema,
} from '../types';
import createAction from '../utils/createAction';
import ResourceManager, { CapitalistMoneyResourceManager } from '../utils/ResourceManager';
import AbstractRole, { type BaseData } from './AbstractRole';
import {
	createAdjustPrices,
	createAdjustWages,
	createApplyPoliticalPressure,
	createBuildCompany,
	createPass,
	createPayLoan,
	createProposeBill,
	createReceiveBenefits,
	createSellCompany,
	createSellToForeignMarket,
	createSkip,
} from './commonActions';
import { createCompany } from './commonMethods';
import Deck from '../cards/Deck';
import { capitalistCompanies } from '../cards/companyCards';

import type Game from '../Game';
import type { BusinessDealCard } from '../cards/businessDealCards';

interface CapitalistData extends BaseData<CapitalistMoneyResourceManager> {
	availableVotingCubes: number;
	priceLevels: Record<TradeableResource, ResourcePriceLevel>;
	storage: Partial<Record<TradeableResource, boolean>>;
	companyDeck: Deck<CompanyCard[]>;
	/** built companies */
	companies: Company[];
	/** which companies are available to purchase */
	companyMarket: Company['id'][];
	marketRefreshAvailable: boolean;
	automationTokens: number;
	freeTradeZoneResources: {
		[ResourceEnum.food]: ResourceManager;
		[ResourceEnum.luxury]: ResourceManager;
	};
}

type BusinessDealResource = typeof ResourceEnum.food | typeof ResourceEnum.luxury;
type BusinessDealGoods = Partial<Record<BusinessDealResource, number>>;

export default class CapitalistRole extends AbstractRole<typeof RoleEnum.capitalist, CapitalistData> {
	readonly id = RoleEnum.capitalist;
	data: CapitalistData;

	constructor(game: Game) {
		super(game);
		const base = this.createBaseState();
		this.data = {
			...base,
			resources: {
				...base.resources,
				money: new CapitalistMoneyResourceManager(),
			},
			companyDeck: new Deck('capitalist companies', capitalistCompanies),
			companies: [],
			companyMarket: [],
			marketRefreshAvailable: false,
			availableVotingCubes: 25,
			automationTokens: 4,
			priceLevels: {
				food: 1,
				healthcare: 1,
				education: 1,
				luxury: 1,
			},
			storage: {},
			freeTradeZoneResources: {
				food: new ResourceManager({ name: 'freeTradeZone:food' }),
				luxury: new ResourceManager({ name: 'freeTradeZone:luxury' }),
			},
		};
	}

	company = createCompany(this);

	setupBoard() {
		this.data.resources.money.add(120);
		this.data.resources.food.add(1);
		this.data.resources.luxury.add(2);
		this.data.resources.education.add(2);
		this.data.resources.influence.add(1);

		this.data.actionDeck.shuffle();
		this.refillActionHand();
		this.data.companyDeck.shuffle();

		const draw = (id: string) => {
			this.data.companyDeck.drawById(id);
			return id;
		};

		this.data.companies = [
			{
				id: draw('c-clinic-2'),
				workers: [],
				wages: this.game.getWageId(),
			},
			{
				id: draw('c-college-2'),
				workers: [],
				wages: this.game.getWageId(),
			},
			{
				id: draw('c-shopping-mall-2'),
				workers: [],
				wages: this.game.getWageId(),
			},
			{
				id: draw('c-supermarket-2'),
				workers: [],
				wages: this.game.getWageId(),
			},
		];

		this.data.companyMarket = [
			this.data.companyDeck.draw().id,
			this.data.companyDeck.draw().id,
			this.data.companyDeck.draw().id,
			this.data.companyDeck.draw().id,
		];
	}

	setupRound(): void {
		this.data.resources.money.remove(this.data.resources.money.loans * 5, { canTakeLoans: true, useCapital: true });
		this.refillActionHand();
		this.refillCompanyMarket();
		this.data.marketRefreshAvailable = true;
	}

	refreshCompanyMarket(discardIds: Company['id'][]) {
		if (!this.data.marketRefreshAvailable) throw new Error('capitalist: market refresh already used');
		const uniqueIds = new Set(discardIds);
		if (uniqueIds.size !== discardIds.length) throw new Error('capitalist: duplicate market refresh cards');
		if (discardIds.some(id => !this.data.companyMarket.includes(id))) throw new Error('capitalist: card not in market');
		this.data.companyMarket = this.data.companyMarket.filter(id => !uniqueIds.has(id));
		this.refillCompanyMarket();
		this.data.marketRefreshAvailable = false;
	}

	private refillCompanyMarket() {
		for (let i = this.data.companyMarket.length; i < 4; ++i) {
			if (!this.data.companyDeck.size) {
				this.data.companyDeck = this.data.companyDeck.clone();
				this.data.companyDeck.shuffle();
			}
			const card = this.data.companyDeck.draw();
			this.data.companyMarket.push(card.id);
		}
	}

	getPrice(resource: TradeableResource) {
		return {
			food: [9, 12, 15],
			healthcare: [5, 8, 10],
			education: [5, 8, 10],
			luxury: [5, 8, 10],
		}[resource][this.data.priceLevels[resource]];
	}

	getStorageCapacity(resource: TradeableResource) {
		const base = resource === ResourceEnum.food ? 8 : 12;
		return base + (this.data.storage[resource] ? base : 0);
	}

	getStorageAvailable(resource: TradeableResource) {
		return Math.max(0, this.getStorageCapacity(resource) - this.data.resources[resource].value);
	}

	addToStorage(resource: TradeableResource, amount: number) {
		const added = Math.min(amount, this.getStorageAvailable(resource));
		this.data.resources[resource].add(added);
		return added;
	}

	getFreeTradeZoneCapacity(resource: BusinessDealResource) {
		return resource === ResourceEnum.food ? 8 : 12;
	}

	getFreeTradeZoneAvailable(resource: BusinessDealResource) {
		return Math.max(0, this.getFreeTradeZoneCapacity(resource) - this.data.freeTradeZoneResources[resource].value);
	}

	addToFreeTradeZone(resource: BusinessDealResource, amount: number) {
		const added = Math.min(amount, this.getFreeTradeZoneAvailable(resource));
		this.data.freeTradeZoneResources[resource].add(added);
		return added;
	}

	validateBusinessDealGoods(card: BusinessDealCard, storage: BusinessDealGoods, freeTradeZone: BusinessDealGoods) {
		const requested = (resource: BusinessDealResource) => (storage[resource] ?? 0) + (freeTradeZone[resource] ?? 0);
		const numbers = [storage.food ?? 0, storage.luxury ?? 0, freeTradeZone.food ?? 0, freeTradeZone.luxury ?? 0];
		return [
			['validGoods', numbers.every(amount => Number.isInteger(amount) && amount >= 0)],
			[
				'availableGoods',
				([ResourceEnum.food, ResourceEnum.luxury] as const).every(
					resource => requested(resource) <= (card.goods[resource] ?? 0),
				),
			],
			['takesGoods', requested(ResourceEnum.food) + requested(ResourceEnum.luxury) > 0],
			[
				'storageCapacity',
				([ResourceEnum.food, ResourceEnum.luxury] as const).every(
					resource => (storage[resource] ?? 0) <= this.getStorageAvailable(resource),
				),
			],
		] as Array<[string, boolean]>;
	}

	performBusinessDeal(id: BusinessDealCard['id'], storage: BusinessDealGoods, freeTradeZone: BusinessDealGoods) {
		const card = this.game.data.board.decks.businessDealDeck.getOriginalCard(id);
		this.data.resources.money.remove(card.cost);

		if (storage.food) this.addToStorage(ResourceEnum.food, storage.food);
		if (storage.luxury) this.addToStorage(ResourceEnum.luxury, storage.luxury);

		if (storage.food || storage.luxury) {
			const tariff =
				this.game.data.board.policies.foreignTrade === 0
					? card.tariffs[0]
					: this.game.data.board.policies.foreignTrade === 1
						? card.tariffs[1]
						: 0;
			this.data.resources.money.remove(tariff);
			this.game.data.roles.state.data.resources.money.add(tariff);
		}

		if (freeTradeZone.food) this.addToFreeTradeZone(ResourceEnum.food, freeTradeZone.food);
		if (freeTradeZone.luxury) this.addToFreeTradeZone(ResourceEnum.luxury, freeTradeZone.luxury);

		this.game.data.board.businessDealCards = this.game.data.board.businessDealCards.filter(c => c !== id);
	}

	basicActions = {
		...createPass(this),
		...createProposeBill(this),
		...createBuildCompany(this),
		...createSellCompany(this),
		...createSellToForeignMarket(this),
		/** pay ¥, goods to storage (tariff ¥) and/or FTZ → discard */
		makeBusinessDeal: createAction({
			playerInputSchema: z.object({
				id: BusinessDealIdSchema,
				storage: z.object({
					food: z.number().int().min(0).optional(),
					luxury: z.number().int().min(0).optional(),
				}),
				freeTradeZone: z.object({
					food: z.number().int().min(0).optional(),
					luxury: z.number().int().min(0).optional(),
				}),
			}),
			condition: () => [
				['hasDeals', this.game.data.board.businessDealCards.length > 0],
				[
					'hasMoney',
					this.game.data.board.businessDealCards.some(
						id =>
							this.data.resources.money.value >= this.game.data.board.decks.businessDealDeck.getOriginalCard(id).cost,
					),
				],
			],
			validateInput: ({ id, storage, freeTradeZone }) => {
				const card = this.game.data.board.decks.businessDealDeck.getOriginalCard(id, { safe: true });
				if (!card) return [['knownDeal', false]];
				return [
					['inMarket', this.game.data.board.businessDealCards.includes(id)],
					...this.validateBusinessDealGoods(card, storage, freeTradeZone),
				];
			},
			run: ({ id, storage, freeTradeZone }) => {
				this.performBusinessDeal(id, storage, freeTradeZone);
			},
		}),
		/** pay 30¥ → gain 3🟣 */
		lobby: createAction({
			condition: () => [
				['hasInfluence', this.game.data.board.availableInfluence > 0],
				['hasMoney', this.data.resources.money.value >= 30],
			],
			run: () => {
				const diff = Math.min(3, this.game.data.board.availableInfluence);
				this.data.resources.money.remove(30, { useCapital: true });
				this.data.resources.influence.add(diff);
				this.game.data.board.availableInfluence -= diff;
			},
		}),
		...createApplyPoliticalPressure(this),
	};

	freeActions = {
		...createSkip(this),
		...createAdjustPrices(this),
		...createAdjustWages(this),
		/** give 5¥ to a class → commit */
		giveBonus: createAction({
			playerInputSchema: CompanyIdSchema,
			condition: () => [['hasMoney', this.data.resources.money.value >= 5]],
			validateInput: companyId => {
				const company = this.company(companyId, { safe: true });
				const workerClasses = new Set(
					company?.workers.map(workerId => this.game.getWorkerById(workerId).worker.role) ?? [],
				);
				return [
					['knownCompany', !!company],
					['operationalCompany', !!company && this.game.isCompanyOperationalFor(company)],
					['hasWorkers', !!company?.workers.length],
					['singleWorkerClass', workerClasses.size <= 1],
				];
			},
			run: companyId => {
				const company = this.company(companyId);
				let targetRole: z.infer<typeof RoleNameSchema> | null = null;
				for (const workerId of company.workers) {
					const { worker } = this.game.getWorkerById(workerId);
					worker.committed = true;
					targetRole = worker.role;
				}
				if (!targetRole) throw new Error('no target role');
				this.data.resources.money.remove(5);
				this.game.data.roles[targetRole].data.resources.money.add(5);
			},
		}),
		/** buy storage for 20¥ per tile (max 1 storage tile per type for whole game) */
		buyStorage: createAction({
			playerInputSchema: TradeableResourceSchema,
			condition: () => [
				['hasMoney', this.data.resources.money.value >= 20],
				['hasStorage', _.filter(this.data.storage).length < 4],
			],
			validateInput: resource => [
				['storageNotOwned', !this.data.storage[resource]],
				[
					'producesResource',
					this.data.companies.some(company => this.game.getCompanyDefinition(company.id).industry === resource),
				],
			],
			run: resource => {
				this.data.storage[resource] = true;
				this.data.resources.money.remove(20);
			},
		}),
		...createReceiveBenefits(this),
		...createPayLoan(this),
	};
}
