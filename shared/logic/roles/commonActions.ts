import _ from 'lodash';
import { z } from 'zod';
import { objectEntries } from 'shared/utils/ts';

import {
	AssignWorkersSchema,
	BuyGoodsAndServicesSourcesSchema,
	type Company,
	CompanyIdSchema,
	type CompanyCard,
	type CompanyWorker,
	CompanyWorkerIdSchema,
	CompanyWorkerTypeSchema,
	IndustrySchema,
	PolicyEnumSchema,
	PolicyValueSchema,
	ResourceEnumSchema,
	RoleEnum,
	RoleNameSchema,
	type RoleName,
	type RoleNameWorkingMiddleClass,
	type TradeableResource,
	TradeableResourceAndInfluenceSchema,
	TradeableResourceSchema,
	WageIdSchema,
	WorkerTypeEnum,
} from '../types';
import createAction from '../utils/createAction';

import type MiddleClassRole from './MiddleClassRole';
import type WorkingClassRole from './WorkingClassRole';
import type CapitalistRole from './CapitalistRole';
import type StateRole from './StateRole';

/** place bill +/- 1 step (spend 1 🟣 for immediate vote) */
export function createProposeBill(role: WorkingClassRole | MiddleClassRole | CapitalistRole | StateRole) {
	return {
		proposeBill: createAction({
			playerInputSchema: z.object({
				policy: PolicyEnumSchema,
				value: PolicyValueSchema,
				immediateVote: z.boolean().optional(),
				preferences: z.record(RoleNameSchema, z.boolean()).optional(),
				influence: z.record(RoleNameSchema, z.number().int().min(0)).optional(),
			}),
			condition: () => [
				[
					'hasVotes',
					Object.values(role.game.data.board.policyProposals).filter(p => p && p.role === role.id).length < 3,
				],
			],
			validateInput: ({ policy, value, immediateVote, influence }) => [
				['notProposed', !role.game.data.board.policyProposals[policy]],
				['notBlocked', !role.game.data.board.policyProposalLocks[policy]],
				['isDifferent', role.game.data.board.policies[policy] !== value],
				['isAdjacent', Math.abs(role.game.data.board.policies[policy] - value) === 1],
				['hasImmediateVoteInfluence', !immediateVote || immediateVoteInfluence(role).value >= 1],
				[
					'hasVotingInfluence',
					!influence ||
						Object.entries(influence).every(
							([roleName, amount]) => amount <= electionInfluenceAvailable(role, roleName as RoleName),
						),
				],
			],
			run: ({ policy, value, immediateVote, preferences, influence }) => {
				role.game.data.board.policyProposals[policy] = {
					role: role.id,
					value,
				};
				if (immediateVote) {
					immediateVoteInfluence(role).remove(1);
					role.game.resolveElection(policy, {
						preferences: preferences ?? {},
						influence: influence ?? {},
					});
				}
			},
		}),
	};
}

function immediateVoteInfluence(role: WorkingClassRole | MiddleClassRole | CapitalistRole | StateRole) {
	return role.id === RoleEnum.state
		? role.game.data.roles.state.data.resources.personalInfluence
		: role.data.resources.influence;
}

function electionInfluenceAvailable(
	role: WorkingClassRole | MiddleClassRole | CapitalistRole | StateRole,
	roleName: RoleName,
) {
	return roleName === RoleEnum.state
		? role.game.data.roles.state.data.resources.personalInfluence.value
		: role.game.data.roles[roleName].data.resources.influence.value;
}

/** hidden action to account for skipping the free action */
export function createSkip(_role: WorkingClassRole | MiddleClassRole | CapitalistRole | StateRole) {
	return {
		skip: createAction({
			run: () => void 0,
		}),
	};
}

export function createPass(_role: WorkingClassRole | MiddleClassRole | CapitalistRole | StateRole) {
	return {
		pass: createAction({
			run: () => void 0,
		}),
	};
}

/** 50¥ (CC: from Capital) → discard loan (max 1 loan payoff/action) */
export function createPayLoan(role: WorkingClassRole | MiddleClassRole | CapitalistRole | StateRole) {
	return {
		payLoan: createAction({
			condition: () => [
				['hasLoans', role.data.resources.money.loans > 0],
				['hasMoney', role.data.resources.money.value >= 50],
			],
			run: () => {
				role.data.resources.money.removeLoans(1);
				role.data.resources.money.remove(50, { useCapital: role.id === RoleEnum.capitalist } as any);
			},
		}),
	};
}

/** from G&S → 1x Pop. → 1 🔴 / 🟡 → + 2x + unskilled worker */
export function createUseHealthcare(role: WorkingClassRole | MiddleClassRole) {
	return {
		useHealthcare: createAction({
			playerInputSchema: z
				.object({
					workerType: CompanyWorkerTypeSchema.optional(),
				})
				.optional()
				.default({}),
			condition: () => [
				['hasHealthcare', role.data.resources.healthcare.value >= role.getPopulation()],
				['hasAvailableWorker', Object.values(role.data.availableWorkers).some(count => count > 0)],
			],
			validateInput: ({ workerType }) => [
				[
					'hasAvailableHealthcareWorker',
					role.data.availableWorkers.unskilled > 0 ||
						(!!workerType && workerType !== WorkerTypeEnum.unskilled && role.data.availableWorkers[workerType] > 0),
				],
			],
			run: ({ workerType }) => {
				role.data.resources.healthcare.remove(role.getPopulation());
				role.increaseProsperity({ withHealthcare: true });
				const type = role.data.availableWorkers.unskilled > 0 ? WorkerTypeEnum.unskilled : workerType;
				if (!type) throw new Error('useHealthcare requires an available worker type');
				role.newWorker(type);
			},
		}),
	};
}

/** from G&S → 1x Pop. → 1 🔴 / 🟡 */
export function createUseEducation(role: WorkingClassRole | MiddleClassRole) {
	return {
		useEducation: createAction({
			playerInputSchema: z.object({
				workerId: CompanyWorkerIdSchema,
				type: CompanyWorkerTypeSchema,
			}),
			condition: () => [['hasEducation', role.data.resources.education.value >= role.getPopulation()]],
			validateInput: ({ workerId, type }) => {
				const worker = role.worker(workerId, { safe: true });
				return [
					['workerExists', !!worker],
					['skilledWorkerType', type !== WorkerTypeEnum.unskilled],
					['isDifferentWorkerType', !!worker && worker.type !== type],
					['hasAvailableWorkers', role.data.availableWorkers[type] > 0],
					[
						'workerCanRemainAssigned',
						!worker?.company ||
							role.game.canWorkersFillCompany(
								role.game.getCompanyById(worker.company).company.workers,
								worker.company,
								{
									workerTypes: { [worker.id]: type },
								},
							),
					],
				];
			},
			run: ({ workerId, type }) => {
				const worker = role.worker(workerId);
				const previousType = worker.type;
				role.increaseProsperity();
				role.data.resources.education.remove(role.getPopulation());
				worker.type = type;
				--role.data.availableWorkers[type];
				++role.data.availableWorkers[previousType];
			},
		}),
	};
}

/** from G&S 1x Population → 1 🔴 / 🟡 */
export function createUseLuxury(role: WorkingClassRole | MiddleClassRole) {
	return {
		useLuxury: createAction({
			condition: () => [['hasLuxury', role.data.resources.luxury.value >= role.getPopulation()]],
			run: () => {
				role.data.resources.luxury.remove(role.getPopulation());
				role.increaseProsperity();
			},
		}),
	};
}

/** any/all prices, any value */
export function createAdjustPrices(role: MiddleClassRole | CapitalistRole) {
	return {
		adjustPrices: createAction({
			playerInputSchema: z.record(IndustrySchema, PolicyValueSchema),
			run: prices => {
				Object.assign(role.data.priceLevels, prices);
			},
		}),
	};
}

/** raise = commit, committed = cannot lower (Labor Market) */
export function createAdjustWages(role: MiddleClassRole | CapitalistRole | StateRole) {
	return {
		adjustWages: createAction({
			playerInputSchema: z.array(
				z.object({
					companyId: z.string(),
					wages: WageIdSchema,
				}),
			),
			validateInput: toAdjust =>
				toAdjust.flatMap(({ companyId, wages }) => {
					const company = role.company(companyId, { safe: true });
					const isLower = !!company && Number(wages.slice(1)) < Number(company.wages.slice(1));
					return [
						['knownCompany', !!company],
						['minWage', role.game.isWageAllowed(wages)],
						['noCommittedWorkersOnLowerWage', !company || !isLower || !hasCommittedWageWorker(role, company)],
					] satisfies Array<[string, boolean]>;
				}),
			run: toAdjust => {
				for (const { companyId, wages } of toAdjust) {
					const company = role.company(companyId);
					const isHigher = Number(wages.slice(1)) > Number(company.wages.slice(1));
					company.wages = wages;
					if (isHigher) {
						for (const workerId of company.workers) {
							const { worker } = role.game.getWorkerById(workerId);
							worker.committed = true;
						}
					}
				}
			},
		}),
	};
}

function hasCommittedWageWorker(role: MiddleClassRole | CapitalistRole | StateRole, company: Company) {
	return company.workers.some(workerId => {
		const { worker } = role.game.getWorkerById(workerId);
		if (!worker.committed) return false;
		return role.id !== RoleEnum.middleClass || worker.role === RoleEnum.workingClass;
	});
}

/** skilled worker(s) in unskilled slot ↔ unemployed worker (keep committed or non-committed) */
export function createSwapWorkers(role: WorkingClassRole | MiddleClassRole) {
	return {
		swapWorkers: createAction({
			playerInputSchema: z.array(z.tuple([CompanyWorkerIdSchema, CompanyWorkerIdSchema])),
			condition: () => [['hasUnemployedWorkers', role.data.workers.some(isUnemployedWorker)]],
			validateInput: tuples => {
				const ids = tuples.flat();
				return [
					['uniqueWorkers', new Set(ids).size === ids.length],
					...tuples.flatMap(tuple => {
						const workers = tuple.map(id => role.worker(id, { safe: true }));
						const swap = normalizeWorkerSwap(role, tuple);
						return [
							['knownWorkers', workers.every(Boolean)],
							['ownedWorkers', workers.every(worker => worker?.role === role.id)],
							['employedSkilledInUnskilledSlot', !!swap],
							['unemployedWorker', !!swap],
						] satisfies Array<[string, boolean]>;
					}),
				];
			},
			run: tuples => {
				for (const tuple of tuples) {
					const [employedId, unemployedId] = normalizeWorkerSwap(role, tuple)!;
					const employed = role.worker(employedId);
					const unemployed = role.worker(unemployedId);
					const { company } = role.game.getCompanyById(employed.company!);
					company.workers = company.workers.map(workerId => (workerId === employedId ? unemployedId : workerId));
					unemployed.company = employed.company;
					unemployed.committed = employed.committed;
					employed.company = null;
					employed.committed = false;
				}
				role.game.settleWorkerPlacement();
			},
		}),
	};
}

function normalizeWorkerSwap(
	role: WorkingClassRole | MiddleClassRole,
	[id1, id2]: [CompanyWorker['id'], CompanyWorker['id']],
) {
	const worker1 = role.worker(id1, { safe: true });
	const worker2 = role.worker(id2, { safe: true });
	if (!worker1 || !worker2 || worker1.role !== role.id || worker2.role !== role.id) return null;
	if (canSwapWorkerOut(role, worker1) && isUnemployedWorker(worker2)) return [id1, id2] as const;
	if (canSwapWorkerOut(role, worker2) && isUnemployedWorker(worker1)) return [id2, id1] as const;
	return null;
}

function canSwapWorkerOut(role: WorkingClassRole | MiddleClassRole, worker: CompanyWorker) {
	if (!worker.company || worker.union || worker.type === WorkerTypeEnum.unskilled) return false;
	const { company } = role.game.getCompanyById(worker.company);
	return role.game.canWorkersFillCompany(company.workers, company.id, {
		workerTypes: { [worker.id]: WorkerTypeEnum.unskilled },
	});
}

function isUnemployedWorker(worker: CompanyWorker) {
	return !worker.company && !worker.union;
}

/** take State Benefits → State gains 1★ */
export function createReceiveBenefits(role: WorkingClassRole | MiddleClassRole | CapitalistRole) {
	return {
		receiveBenefits: createAction({
			condition: () => [
				['only4Players', role.game.data.players.length === 4],
				['hasBenefits', role.game.data.roles.state.getBenefits(role.id).length > 0],
			],
			run: () => {
				role.game.data.roles.state.receiveBenefits(role.id);
			},
		}),
	};
}

/** add 3 cubes to bag */
export function createApplyPoliticalPressure(role: WorkingClassRole | MiddleClassRole | CapitalistRole) {
	return {
		applyPoliticalPressure: createAction({
			condition: () => [['hasCubes', role.data.availableVotingCubes >= 1]],
			run: () => {
				const toAdd = Math.min(3, role.data.availableVotingCubes);
				role.data.availableVotingCubes -= toAdd;
				role.game.data.board.votingCubeBag[role.id] += toAdd;
			},
		}),
	};
}

/** 1-3 un-employed or non-committed workers → commit (and/or Trade Union WC) */
export function createAssignWorkers(role: WorkingClassRole | MiddleClassRole) {
	return {
		assignWorkers: createAction({
			playerInputSchema: AssignWorkersSchema,
			validateInput: toAssign => role.game.validateAssignWorkers(toAssign, role.id),
			run: toAssign => {
				role.game.assignWorkers(toAssign);
			},
		}),
	};
}

/** up to 1 per Population × 2 sources (1 type) */
export function createBuyGoodsAndServices(role: WorkingClassRole | MiddleClassRole) {
	return {
		buyGoodsAndServices: createAction({
			playerInputSchema: z.array(
				z.object({
					resource: TradeableResourceAndInfluenceSchema,
					count: z.number().int().positive(),
					source: BuyGoodsAndServicesSourcesSchema,
				}),
			),
			validateInput: toBuy => {
				const sourceTotals = [...new Set(toBuy.map(item => item.source))].map(source => ({
					source,
					count: toBuy.filter(item => item.source === source).reduce((sum, item) => sum + item.count, 0),
				}));
				const sourceResourceTotals = toBuy.map(item => ({
					source: item.source,
					resource: item.resource,
					count: toBuy
						.filter(other => other.source === item.source && other.resource === item.resource)
						.reduce((sum, other) => sum + other.count, 0),
				}));
				return [
					['hasPurchase', toBuy.length > 0],
					['oneResource', new Set(toBuy.map(item => item.resource)).size <= 1],
					['maxTwoSources', new Set(toBuy.map(item => item.source)).size <= 2],
					['sourceLimit', sourceTotals.every(item => item.count <= role.getPopulation())],
					['sourceSellsResource', toBuy.every(item => buyGoodsSourceSells(role, item.source, item.resource))],
					[
						'sourceAvailable',
						sourceResourceTotals.every(
							item => item.count <= getBuyGoodsSourceAvailable(role, item.source, item.resource),
						),
					],
					['hasMoney', getBuyGoodsCost(role, toBuy) <= role.data.resources.money.value],
				];
			},
			run(toBuy) {
				for (const { resource, count, source } of toBuy) {
					if (source === 'foreign-market') {
						if (resource !== ResourceEnumSchema.enum.food && resource !== ResourceEnumSchema.enum.luxury)
							throw new Error('only foreign market sells food and luxury');
						role.game.buyFromForeignMarket(role.id, resource, count, {
							payTarriff: true,
						});
						continue;
					}

					if (source === RoleEnum.middleClass) {
						if (resource === ResourceEnumSchema.enum.influence) throw new Error('middle class does not sell influence');
						const middleClass = role.game.data.roles.middleClass;
						middleClass.data.producedResources[resource].remove(count);
						role.data.resources[resource].add(count);
						if (role.id !== RoleEnum.middleClass) {
							role.game.transferMoney(role.id, RoleEnum.middleClass, middleClass.getPrice(resource) * count);
						}
						continue;
					}

					role.buyGoods(role.game.data.roles[source], resource, count);
				}
			},
		}),
	};
}

type BuyGoodsInput = Array<{
	resource: z.infer<typeof TradeableResourceAndInfluenceSchema>;
	count: number;
	source: z.infer<typeof BuyGoodsAndServicesSourcesSchema>;
}>;

function buyGoodsSourceSells(
	role: WorkingClassRole | MiddleClassRole,
	source: z.infer<typeof BuyGoodsAndServicesSourcesSchema>,
	resource: z.infer<typeof TradeableResourceAndInfluenceSchema>,
) {
	if (source === 'foreign-market')
		return resource === ResourceEnumSchema.enum.food || resource === ResourceEnumSchema.enum.luxury;
	if (source === RoleEnum.capitalist) return resource !== ResourceEnumSchema.enum.influence;
	if (source === RoleEnum.middleClass)
		return role.game.data.roles.middleClass.active && resource !== ResourceEnumSchema.enum.influence;
	return true;
}

function getBuyGoodsSourceAvailable(
	role: WorkingClassRole | MiddleClassRole,
	source: z.infer<typeof BuyGoodsAndServicesSourcesSchema>,
	resource: z.infer<typeof TradeableResourceAndInfluenceSchema>,
) {
	if (!buyGoodsSourceSells(role, source, resource)) return 0;
	if (source === 'foreign-market') return Number.POSITIVE_INFINITY;
	if (source === RoleEnum.middleClass) {
		if (resource === ResourceEnumSchema.enum.influence) return 0;
		return role.game.data.roles.middleClass.data.producedResources[resource].value;
	}
	return role.game.data.roles[source].data.resources[resource].value;
}

function getBuyGoodsCost(role: WorkingClassRole | MiddleClassRole, toBuy: BuyGoodsInput) {
	return toBuy.reduce((sum, { source, resource, count }) => {
		if (!buyGoodsSourceSells(role, source, resource)) return sum;
		if (source === RoleEnum.middleClass && role.id === RoleEnum.middleClass) return sum;
		if (source === 'foreign-market') {
			if (resource !== ResourceEnumSchema.enum.food && resource !== ResourceEnumSchema.enum.luxury) return sum;
			return sum + role.game.getForeignMarketPrice(resource, { payTarriff: true }) * count;
		}
		return sum + role.game.data.roles[source].getPrice(resource as TradeableResource) * count;
	}, 0);
}

export function createBuildCompany(role: MiddleClassRole | CapitalistRole) {
	return {
		buildCompany: createAction({
			playerInputSchema: z.object({
				companyId: CompanyIdSchema,
				workers: z.array(CompanyWorkerIdSchema),
			}),
			condition: () => [
				['hasSpace', role.data.companies.length < (role.id === RoleEnum.capitalist ? 12 : 8)],
				['hasMarket', role.data.companyMarket.length > 0],
			],
			validateInput: ({ companyId, workers }) => {
				const inMarket = role.data.companyMarket.includes(companyId);
				const result: Array<[string, boolean]> = [['inMarket', inMarket]];
				if (inMarket) result.push(...validateBuildWorkers(role, companyId, workers));
				return result;
			},
			run: ({ companyId, workers }) => {
				role.data.resources.money.remove(role.game.getCompanyDefinition(companyId).cost);
				role.data.marketRefreshAvailable = false;
				role.data.companyMarket = role.data.companyMarket.filter(id => id !== companyId);
				role.data.companies.push({
					id: companyId,
					workers: [],
					wages: role.game.getWageId(),
				});
				if (workers.length > 0) {
					role.game.assignWorkers(
						workers.map(workerId => ({
							workerId,
							target: 'company',
							companyId,
						})),
					);
				}
			},
		}),
	};
}

function validateBuildWorkers(
	role: MiddleClassRole | CapitalistRole,
	companyId: string,
	workerIds: number[],
): Array<[string, boolean]> {
	const lookups = workerIds.map(workerId => {
		try {
			return role.game.getWorkerById(workerId);
		} catch {
			return null;
		}
	});
	const selected = lookups.flatMap(item => (item ? [item] : []));
	const workersExist = selected.length === workerIds.length;
	const workersFit = workerIds.length === 0 || (workersExist && role.game.canWorkersFillCompany(workerIds, companyId));
	const def = role.game.getCompanyDefinition(companyId);

	if (role.id === RoleEnum.middleClass) {
		const middleWorkerIds = selected
			.filter(({ roleName }) => roleName === RoleEnum.middleClass)
			.map(({ worker }) => worker.id);
		const workingEmployees = selected
			.filter(({ roleName }) => roleName === RoleEnum.workingClass)
			.map(({ worker }) => worker);
		return [
			['workersExist', workersExist],
			['workersFit', workersFit],
			['middleClassRequiredWorkers', workersExist && role.game.canWorkersFillCompany(middleWorkerIds, companyId)],
			['workingEmployeeUnemployed', workingEmployees.every(isBuildUnemployedWorker)],
			[
				'unskilledWorkerPriority',
				workingEmployees.length === 0 ||
					buildWorkersFollowUnskilledPriority(role, def, workingEmployees, RoleEnum.workingClass),
			],
		];
	}

	const selectedRoles = new Set(selected.map(({ roleName }) => roleName));
	const selectedRole = selected[0]?.roleName;
	return [
		['workersExist', workersExist],
		['workersFit', workersFit],
		['singleWorkerClass', workerIds.length === 0 || selectedRoles.size === 1],
		['buildWorkersUnemployed', selected.every(({ worker }) => isBuildUnemployedWorker(worker))],
		[
			'unskilledWorkerPriority',
			workerIds.length === 0 ||
				selectedRoles.size !== 1 ||
				buildWorkersFollowUnskilledPriority(
					role,
					def,
					selected.map(({ worker }) => worker),
					selectedRole!,
				),
		],
	];
}

function isBuildUnemployedWorker(worker: CompanyWorker) {
	return !worker.company && !worker.union && !worker.committed;
}

function buildWorkersFollowUnskilledPriority(
	role: MiddleClassRole | CapitalistRole,
	def: CompanyCard,
	selectedWorkers: CompanyWorker[],
	workerRole: RoleNameWorkingMiddleClass,
) {
	const unskilledSlots = def.workers.filter(
		slot => slot.type === WorkerTypeEnum.unskilled && slot.roles.includes(workerRole),
	);
	if (!unskilledSlots.length) return true;
	const availableUnskilled = role.game.data.roles[workerRole].data.workers.filter(
		worker => worker.type === WorkerTypeEnum.unskilled && isBuildUnemployedWorker(worker),
	).length;
	const selectedUnskilled = selectedWorkers.filter(worker => worker.type === WorkerTypeEnum.unskilled).length;
	return selectedUnskilled >= Math.min(availableUnskilled, unskilledSlots.length);
}

/** company with non-committed workers → gain ¥ + workers to unemployed */
export function createSellCompany(role: MiddleClassRole | CapitalistRole) {
	return {
		sellCompany: createAction({
			playerInputSchema: CompanyIdSchema,
			condition: () => [['hasCompany', role.data.companies.length > 0]],
			validateInput: companyId => [
				[
					'noCommittedWorkers',
					role.company(companyId).workers.every(workerId => !role.game.getWorkerById(workerId).worker.committed),
				],
			],
			run(companyId) {
				const company = role.company(companyId);
				for (const workerId of company.workers) {
					const { worker } = role.game.getWorkerById(workerId);
					worker.company = null;
				}
				company.workers = [];
				role.data.resources.money.add(role.game.getCompanyDefinition(companyId).cost);
				if (company.automationToken) {
					++(role as CapitalistRole).data.automationTokens;
					company.automationToken = false;
				}
				role.data.companies = role.data.companies.filter(c => c.id !== companyId);
				role.game.settleWorkerPlacement();
			},
		}),
	};
}

/** 1x per transaction (MC = 1x per transaction, State = only from supply) */
export function createSellToForeignMarket(role: MiddleClassRole | CapitalistRole | StateRole) {
	return {
		sellToForeignMarket: createAction({
			playerInputSchema: z.record(TradeableResourceSchema, z.tuple([z.boolean(), z.boolean()])),
			validateInput: toSell => {
				const card = role.game.foreignMarketCard;
				const selectedResources = objectEntries(toSell).map(([resource, [used1, used2]]) => {
					const count = (used1 ? card[resource][0].resources : 0) + (used2 ? card[resource][1].resources : 0);
					return { resource, count };
				});
				return [
					['hasSale', selectedResources.some(item => item.count > 0)],
					[
						'hasResources',
						selectedResources.every(item => item.count <= getForeignMarketSaleAvailable(role, item.resource)),
					],
				];
			},
			run(toSell) {
				const card = role.game.foreignMarketCard;
				const remove = (resource: TradeableResource, count: number) => {
					if (role.id === RoleEnum.middleClass) {
						role.data.producedResources[resource].remove(count);
						role.data.score += 1;
					} else {
						role.data.resources[resource].remove(count);
					}
				};
				for (const [resource, [used1, used2]] of objectEntries(toSell)) {
					if (used1) {
						const { money, resources } = card[resource][0];
						remove(resource, resources);
						role.data.resources.money.add(money);
					}
					if (used2) {
						const { money, resources } = card[resource][1];
						remove(resource, resources);
						role.data.resources.money.add(money);
					}
				}
			},
		}),
	};
}

function getForeignMarketSaleAvailable(
	role: MiddleClassRole | CapitalistRole | StateRole,
	resource: TradeableResource,
) {
	if (role.id === RoleEnum.middleClass) return role.data.producedResources[resource].value;
	return role.data.resources[resource].value;
}
