import _ from 'lodash';
import defaultForeignMarketCards from 'shared/logic/cards/foreignMarketCards';
import {
	PolicyEnum,
	ResourceEnum,
	RoleEnum,
	WorkerTypeEnum,
	type Company,
	type CompanyWorker,
	type Industry,
	type PolicyName,
	type Resource,
	type RoleName,
	type TradeableResource,
	type WageId,
} from 'shared/logic/types';

import type Game from 'shared/logic/Game';

export const roleLabels: Record<RoleName, string> = {
	[RoleEnum.workingClass]: 'Working Class',
	[RoleEnum.middleClass]: 'Middle Class',
	[RoleEnum.capitalist]: 'Capitalist Class',
	[RoleEnum.state]: 'State',
};

export const resourceLabels: Record<Resource, string> = {
	[ResourceEnum.money]: 'Money',
	[ResourceEnum.influence]: 'Influence',
	[ResourceEnum.food]: 'Food',
	[ResourceEnum.healthcare]: 'Health',
	[ResourceEnum.education]: 'Education',
	[ResourceEnum.luxury]: 'Luxury',
};

export const industryLabels: Record<Industry, string> = {
	food: 'Agriculture',
	luxury: 'Luxury',
	healthcare: 'Health Care',
	education: 'Education',
	influence: 'Media',
};

export const policyLabels: Record<PolicyName, string> = {
	[PolicyEnum.fiscalPolicy]: 'Fiscal',
	[PolicyEnum.laborMarket]: 'Labor',
	[PolicyEnum.taxation]: 'Tax',
	[PolicyEnum.healthcare]: 'Health',
	[PolicyEnum.education]: 'Education',
	[PolicyEnum.foreignTrade]: 'Trade',
	[PolicyEnum.immigration]: 'Immigration',
};

export const wageLabels: Record<WageId, string> = {
	l1: 'L1',
	l2: 'L2',
	l3: 'L3',
};

export function roleScore(game: Game, role: RoleName) {
	return game.data.roles[role].data.score;
}

export function allCompanies(game: Game) {
	return [
		...game.data.roles.capitalist.data.companies.map(company => ({ owner: RoleEnum.capitalist, company })),
		...game.data.roles.middleClass.data.companies.map(company => ({ owner: RoleEnum.middleClass, company })),
		...game.data.roles.state.data.companies.map(company => ({ owner: RoleEnum.state, company })),
	];
}

export function companyCapacity(role: RoleName) {
	if (role === RoleEnum.capitalist) return 12;
	if (role === RoleEnum.middleClass) return 8;
	if (role === RoleEnum.state) return 9;
	return 0;
}

export function companyStatus(game: Game, company: Company) {
	const operational = game.isCompanyOperationalFor(company);
	if (company.strike) return operational ? 'strike' : 'empty';
	if (operational) return 'operational';
	if (company.workers.length > 0) return 'partial';
	return 'empty';
}

export function workerLabel(worker: CompanyWorker) {
	return worker.type === WorkerTypeEnum.unskilled ? 'Any' : industryLabels[worker.type as Industry];
}

export function resourceValue(game: Game, role: RoleName, resource: Resource) {
	const data = game.data.roles[role].data as any;
	if (role === RoleEnum.middleClass && data.producedResources?.[resource]) {
		return data.producedResources[resource].value;
	}
	return data.resources[resource]?.value ?? 0;
}

export function roleMoneyValue(game: Game, role: RoleName) {
	const money = game.data.roles[role].data.resources.money as any;
	if (role === RoleEnum.capitalist) return money.revenue + money.capital;
	return money.value;
}

export function getUnemployedWorkers(game: Game, role: typeof RoleEnum.workingClass | typeof RoleEnum.middleClass) {
	return game.data.roles[role].data.workers.filter(worker => !worker.company && !worker.union);
}

export function getAssignableWorkers(game: Game, role: typeof RoleEnum.workingClass | typeof RoleEnum.middleClass) {
	return game.data.roles[role].data.workers.filter(worker => !worker.committed && !worker.union);
}

export function getUnionStats(game: Game) {
	const workingClass = game.data.roles.workingClass;
	const industries = Object.values(ResourceEnum).filter(
		(resource): resource is Industry => resource !== ResourceEnum.money && resource !== ResourceEnum.influence,
	);
	const media: Industry = ResourceEnum.influence;
	return [...industries, media].map(industry => {
		const working = game.countWorkingClassIndustryWorkers(industry);
		const unionWorker = workingClass.data.workers.find(worker => worker.union && worker.type === industry);
		return {
			industry,
			working,
			ready: working >= 4 && !unionWorker,
			hasUnion: !!unionWorker,
			needed: Math.max(0, 4 - working),
		};
	});
}

export function eligibleAssignmentTargets(
	game: Game,
	role: typeof RoleEnum.workingClass | typeof RoleEnum.middleClass,
) {
	const targets = allCompanies(game).map(({ owner, company }) => ({
		id: company.id,
		label: `${roleLabels[owner]} / ${game.getCompanyDefinition(company.id).name}`,
	}));
	if (role === RoleEnum.workingClass) {
		for (const union of getUnionStats(game)) {
			targets.push({
				id: `union:${union.industry}`,
				label: union.ready
					? `${industryLabels[union.industry]} Union ready`
					: `${industryLabels[union.industry]} Union`,
			});
		}
	}
	return targets;
}

export function exportAnalytics(game: Game) {
	const current = game.foreignMarketCard;
	const rows = Object.entries(current.transactions).flatMap(([resource, transactions]) =>
		transactions.map((transaction, index) => {
			const resourceName = resource as TradeableResource;
			const unitValue = transaction.money / transaction.resources;
			const deckValues = defaultForeignMarketCards.flatMap(card =>
				card.transactions[resourceName].map(item => item.money / item.resources),
			);
			const sorted = deckValues.toSorted((a, b) => b - a);
			const rank = sorted.findIndex(value => value <= unitValue) + 1;
			const average = _.mean(deckValues);
			return {
				key: `${resource}:${index}`,
				resource: resourceName,
				index,
				resources: transaction.resources,
				money: transaction.money,
				unitValue,
				average,
				rank,
				total: deckValues.length,
				delta: unitValue - average,
			};
		}),
	);
	return rows.toSorted((a, b) => b.unitValue - a.unitValue);
}

export function currentRoleDone(game: Game) {
	const roleName = game.data.currentRoleName;
	if (!roleName) return true;
	const used = game.data.roles[roleName].data.usedActions;
	return used.includes('basic') && used.includes('free');
}
