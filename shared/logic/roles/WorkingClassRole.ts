import _ from 'lodash';
import { z } from 'zod';

import {
	type CompanyWorker,
	type Industry,
	type CompanyWorkerType,
	RoleEnum,
	CompanyIdSchema,
	RoleNameSchema,
	type RoleNameNoWorkingClass,
} from '../types';
import AbstractRole, { type BaseData } from './AbstractRole';
import {
	createApplyPoliticalPressure,
	createAssignWorkers,
	createBuyGoodsAndServices,
	createPass,
	createPayLoan,
	createProposeBill,
	createReceiveBenefits,
	createSkip,
	createSwapWorkers,
	createUseEducation,
	createUseHealthcare,
	createUseLuxury,
} from './commonActions';
import createAction from '../utils/createAction';
import { createGetPopulation, createIncreaseProsperity, createNewWorker, createWorker } from './commonMethods';
import ResourceManager from '../utils/ResourceManager';

import type Game from '../Game';

interface WorkingClassData extends BaseData {
	/**
	 * multiple prosperity levels can have the same value, thus needing to store an index and a mapping
	 * use .getProsperityValue() to get the actual amount
	 */
	prosperityIndex: ResourceManager;
	availableVotingCubes: number;
	workers: CompanyWorker[];
	availableWorkers: Record<CompanyWorkerType, number>;
	strikeTokens: number;
	unions: Partial<Record<Industry, boolean>>;
	demonstration: boolean;
}

export default class WorkingClassRole extends AbstractRole<typeof RoleEnum.workingClass, WorkingClassData> {
	readonly id = RoleEnum.workingClass;
	data: WorkingClassData;

	public readonly prosperityValues: ReadonlyArray<number> = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

	constructor(game: Game) {
		super(game);
		this.data = {
			...super.createBaseState(),
			prosperityIndex: new ResourceManager({
				name: 'workingClass:prosperityIndex',
				value: 0,
				min: 0,
				max: this.prosperityValues.length - 1,
				limitBehavior: 'clamp',
			}),
			availableVotingCubes: 0,
			workers: [],
			availableWorkers: {
				influence: 0,
				food: 0,
				healthcare: 0,
				education: 0,
				luxury: 0,
				unskilled: 0,
			},
			strikeTokens: 0,
			unions: {},
			demonstration: false,
		};
	}

	setupBoard() {
		this.data.resources.money.add(30);
		this.data.resources.influence.add(1);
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

		const fillCompany = (role: RoleNameNoWorkingClass, id: string) => {
			const target = this.game.data.roles[role];
			target.company(id).workers = target.data.companyDeck.getOriginalCard(id).workers.map(w => {
				const workerId = this.newWorker(w.type);
				this.worker(workerId).company = id;
				return workerId;
			});
		};

		fillCompany(RoleEnum.capitalist, 'c-supermarket-2');
		if (this.game.data.players.length === 2) {
			fillCompany(RoleEnum.capitalist, 'c-shopping-mall-2');
			fillCompany(RoleEnum.state, 's-public-hospital-1');
			fillCompany(RoleEnum.state, 's-public-university-1');
		} else {
			fillCompany(RoleEnum.capitalist, 'c-college-2');
			fillCompany(RoleEnum.state, 's-university-hospital-1');
		}

		this.newWorker('unskilled');
		this.game.drawImmigrationCard(this.id);
		if (this.game.data.players.length > 2) this.game.drawImmigrationCard(this.id);
	}

	setupRound(): void {
		this.data.resources.money.remove(this.data.resources.money.loans * 5, { canTakeLoans: true });
		this.data.prosperityIndex.remove(1);
		this.refillActionHand();
		this.newWorker('unskilled');
		this.newWorker('unskilled');
		for (let i = 0; i < this.game.getPolicy('immigration'); ++i) {
			this.game.drawImmigrationCard(this.id);
		}
	}

	increaseProsperity = createIncreaseProsperity(this);
	getPopulation = createGetPopulation(this);
	worker = createWorker(this);
	newWorker = createNewWorker(this);

	getProsperityValue() {
		return this.prosperityValues[this.data.prosperityIndex.value];
	}

	basicActions = {
		...createPass(this),
		...createProposeBill(this),
		...createAssignWorkers(this),
		...createBuyGoodsAndServices(this),
		/** 1-2 tokens → non-committed cos. (L1/L2 wages) → wages ⬆ or no production and +1 🟣 */
		strike: createAction({
			playerInputSchema: z.array(CompanyIdSchema),
			condition: () => [['hasStrikeTokens', this.data.strikeTokens > 0]],
			validateInput: toStrike => {
				const targets = toStrike.flatMap(companyId => {
					try {
						return [this.game.getCompanyById(companyId)];
					} catch {
						return [];
					}
				});
				return [
					['knownCompanies', targets.length === toStrike.length],
					['uniqueCompanies', new Set(toStrike).size === toStrike.length],
					['maxTwoCompanies', toStrike.length <= 2],
					['hasStrikeTokensForTargets', toStrike.length <= this.data.strikeTokens],
					[
						'hasWorkingClassWorker',
						targets.every(({ company }) =>
							company.workers.some(workerId => this.game.getWorkerById(workerId).roleName === RoleEnum.workingClass),
						),
					],
					[
						'noCommittedWorkers',
						targets.every(({ company }) =>
							company.workers.every(workerId => !this.game.getWorkerById(workerId).worker.committed),
						),
					],
					['notLevelThreeWages', targets.every(({ company }) => company.wages !== 'l3')],
					['notAlreadyStruck', targets.every(({ company }) => !company.strike)],
					[
						'stateControlledPublicCompany',
						targets.every(({ roleName }) => roleName !== RoleEnum.state || this.game.data.roles.state.active),
					],
				];
			},
			run: toStrike => {
				for (const companyId of toStrike) {
					const { company } = this.game.getCompanyById(companyId);
					company.strike = true;
					--this.data.strikeTokens;
				}
			},
		}),
		/** unemployed → open slots >= 2 → WC +1 🟣, others -★ (WC choice) */
		demonstration: createAction({
			condition: () => [
				['noDemonstration', !this.data.demonstration],
				['hasUnemployedWorkers', this.canDemonstrate()],
			],
			run: () => {
				this.data.demonstration = true;
			},
		}),
		...createApplyPoliticalPressure(this),
	};

	freeActions = {
		...createSkip(this),
		...createUseHealthcare(this),
		...createUseEducation(this),
		...createUseLuxury(this),
		...createSwapWorkers(this),
		...createReceiveBenefits(this),
		...createPayLoan(this),
	};

	canDemonstrate() {
		const unemployedWorkers = Object.values(this.data.workers).filter(w => !w.company).length;
		if (unemployedWorkers < 2) return false;
		return unemployedWorkers + 2 >= this.countOpenWorkerSlots();
	}

	countOpenWorkerSlots() {
		const middleClassSlots = _.sum(
			Object.values(this.game.data.roles.middleClass.data.companies).map(c => {
				if (c.workers.length) return 0;
				const d = this.game.getCompanyDefinition(c.id);
				return d.workers.filter(w => w.roles.includes(RoleNameSchema.enum.workingClass)).length;
			}),
		);
		const capitalistSlots = _.sum(
			Object.values(this.game.data.roles.capitalist.data.companies).map(c => {
				if (c.workers.length) return 0;
				const d = this.game.getCompanyDefinition(c.id);
				if (d.fullyAutomated) return 0;
				return d.workers.length;
			}),
		);
		const stateSlots = _.sum(
			Object.values(this.game.data.roles.state.data.companies).map(c => {
				if (c.workers.length) return 0;
				const d = this.game.getCompanyDefinition(c.id);
				return d.workers.length;
			}),
		);

		return middleClassSlots + capitalistSlots + stateSlots;
	}
}
