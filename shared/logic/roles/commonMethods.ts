import _ from 'lodash';

import {
	WorkerTypeEnum,
	type Company,
	type CompanyWorker,
	type CompanyWorkerType,
	type ResourcePriceLevel,
	type RoleNameNoWorkingClass,
	type TradeableResource,
} from '../types';
import type WorkingClassRole from './WorkingClassRole';
import type MiddleClassRole from './MiddleClassRole';
import type CapitalistRole from './CapitalistRole';
import type StateRole from './StateRole';

export function createIncreaseProsperity(role: WorkingClassRole | MiddleClassRole) {
	return ({ withHealthcare = false }: { withHealthcare?: boolean } = {}) => {
		role.data.prosperityIndex.add(1);
		role.data.score += role.getProsperityValue();
		if (withHealthcare) role.data.score += 2;
	};
}

export function createGetPopulation(role: WorkingClassRole | MiddleClassRole) {
	return () => _.clamp(Math.ceil((_.size(role.data.workers) - 10) / 3), 3, 10);
}

export function createCompany(role: MiddleClassRole | CapitalistRole | StateRole) {
	return <Safe extends boolean = false>(
		companyId: Company['id'],
		{ safe }: { safe?: Safe } = {},
	): Safe extends true ? Company | undefined : Company => {
		const company = role.data.companies.find(c => c.id === companyId);
		if (!company && !safe) throw new Error(`${role.id}: companyId="${companyId}" not found`);
		return company as any;
	};
}

export function createNewWorker(role: WorkingClassRole | MiddleClassRole) {
	return (workerType: CompanyWorkerType, { fallbackType }: { fallbackType?: CompanyWorkerType } = {}) => {
		const type = resolveNewWorkerType(role.data.availableWorkers, workerType, fallbackType);
		--role.data.availableWorkers[type];
		const id = ++role.game.data.nextWorkerId;
		role.data.workers.push({
			id,
			role: role.id,
			type,
			company: null,
		});
		return id;
	};
}

export function countAvailableNewWorkers(
	availableWorkers: Record<CompanyWorkerType, number>,
	workerType: CompanyWorkerType,
) {
	if (workerType !== WorkerTypeEnum.unskilled) {
		return availableWorkers[workerType] + availableWorkers.unskilled;
	}
	return Object.values(availableWorkers).reduce((sum, count) => sum + count, 0);
}

function resolveNewWorkerType(
	availableWorkers: Record<CompanyWorkerType, number>,
	workerType: CompanyWorkerType,
	fallbackType?: CompanyWorkerType,
) {
	if (availableWorkers[workerType] > 0) return workerType;
	if (workerType !== WorkerTypeEnum.unskilled && availableWorkers.unskilled > 0) return WorkerTypeEnum.unskilled;

	const fallbackTypes = [
		fallbackType,
		WorkerTypeEnum.food,
		WorkerTypeEnum.healthcare,
		WorkerTypeEnum.education,
		WorkerTypeEnum.luxury,
		WorkerTypeEnum.influence,
	].filter((type): type is CompanyWorkerType => !!type && type !== WorkerTypeEnum.unskilled);
	const fallback = fallbackTypes.find(type => availableWorkers[type] > 0);
	if (workerType === WorkerTypeEnum.unskilled && fallback) return fallback;
	throw new Error(`no ${workerType} workers available`);
}

export function createWorker(role: WorkingClassRole | MiddleClassRole) {
	return <Safe extends boolean = false>(
		workerId: CompanyWorker['id'],
		{ safe }: { safe?: Safe } = {},
	): Safe extends true ? CompanyWorker | undefined : CompanyWorker => {
		const worker = role.data.workers.find(w => w.id === workerId);
		if (!worker && !safe) throw new Error(`${role.id}: workerId="${workerId}" not found`);
		return worker as any;
	};
}

/** staff another class's company with new workers of this role */
export function fillCompany(
	role: WorkingClassRole | MiddleClassRole,
	owner: RoleNameNoWorkingClass,
	companyId: Company['id'],
) {
	const target = role.game.data.roles[owner];
	target.company(companyId).workers = target.data.companyDeck.getOriginalCard(companyId).workers.map(w => {
		const workerId = role.newWorker(w.type);
		role.worker(workerId).company = companyId;
		return workerId;
	});
}

const privateSectorPrices: Record<TradeableResource, Record<ResourcePriceLevel, number>> = {
	food: [9, 12, 15],
	healthcare: [5, 8, 10],
	education: [5, 8, 10],
	luxury: [5, 8, 10],
};

export function createGetPrice(role: MiddleClassRole | CapitalistRole) {
	return (resource: TradeableResource) => privateSectorPrices[resource][role.data.priceLevels[resource]];
}

export function refillCompanyMarket(role: MiddleClassRole | CapitalistRole) {
	for (let i = role.data.companyMarket.length; i < role.companyMarketSize; ++i) {
		role.data.companyDeck = role.data.companyDeck.orReshuffled();
		role.data.companyMarket.push(role.data.companyDeck.draw().id);
	}
}

export function refreshCompanyMarket(role: MiddleClassRole | CapitalistRole, discardIds: Company['id'][]) {
	if (!role.data.marketRefreshAvailable) throw new Error(`${role.id}: market refresh already used`);
	const uniqueIds = new Set(discardIds);
	if (uniqueIds.size !== discardIds.length) throw new Error(`${role.id}: duplicate market refresh cards`);
	if (discardIds.some(id => !role.data.companyMarket.includes(id))) throw new Error(`${role.id}: card not in market`);
	role.data.companyMarket = role.data.companyMarket.filter(id => !uniqueIds.has(id));
	refillCompanyMarket(role);
	role.data.marketRefreshAvailable = false;
}
