import type Game from './Game';
import {
	PolicyEnum,
	ResourceEnum,
	RoleEnum,
	WorkerTypeEnum,
	type CompanyCard,
	type CompanyTradeableResource,
	type CompanyWorker,
	type CompanyWorkerType,
	type PolicyName,
	type PolicyValue,
	type Resource,
	type RoleName,
	type RoleNameNoState,
	type RoleNameWorkingMiddleClass,
	type TradeableResource,
} from './types';

import type { ActionCard } from './cards/actionCards';
import { countAvailableNewWorkers } from './roles/commonMethods';
import type {
	CardRequirement,
	PlayerClass,
	SingleAmountEffectReward,
	StateEffect,
	StateEffectAmount,
	TargetRole,
} from '../../fixtures/assets/decks-sorted/types';

export interface AppliedCardEffect {
	type: string;
	action?: string;
	targets: string[];
	amount: number;
	applied: boolean;
	effect: StateEffect;
	note?: string;
}

export type CardEffectResolution =
	| {
			type: 'policy';
			policy: PolicyName;
			value: PolicyValue;
			immediateVote?: boolean;
			preferences?: Partial<Record<RoleName, boolean>>;
			influence?: Partial<Record<RoleName, number>>;
	  }
	| { type: 'choice'; optionIndex: number; cardId?: string }
	| { type: 'card'; cardId: string; storage?: BusinessDealGoods; freeTradeZone?: BusinessDealGoods }
	| { type: 'cost'; cost: number }
	| { type: 'event'; cardId: string }
	| {
			type: 'immediate-vote';
			policy: PolicyName;
			preferences?: Partial<Record<RoleName, boolean>>;
			influence?: Partial<Record<RoleName, number>>;
	  }
	| { type: 'target-role'; role: PlayerClass }
	| {
			type: 'resource';
			resource: Resource;
			amount?: number;
			source?: ResourceEffectEndpoint;
			target?: ResourceEffectEndpoint;
	  }
	| {
			type: 'resource-combination';
			amounts: Partial<Record<Resource, number>>;
	  }
	| {
			type: 'resource-source-split';
			amounts: Partial<Record<RoleName, number>>;
	  }
	| {
			type: 'resource-target-split';
			resource: Resource;
			amounts: Partial<Record<PlayerClass, number>>;
	  }
	| {
			type: 'money-target-selection';
			targets: PlayerClass[];
	  }
	| {
			type: 'vote-target-split';
			amounts: Partial<Record<PlayerClass, number>>;
	  }
	| { type: 'storage-resource'; resource: Resource }
	| { type: 'company'; companyId: string }
	| { type: 'worker-type'; workerType: CompanyWorkerType; role?: RoleNameWorkingMiddleClass; companyId?: string }
	| { type: 'worker-assignment'; assignments: WorkerAssignmentResolution[] }
	| { type: 'worker-selection'; workerIds: CompanyWorker['id'][] };

type ResourceEffectEndpoint = RoleName | 'foreign-market' | 'market' | 'bank' | 'supply';
type BusinessDealGoods = Partial<Record<typeof ResourceEnum.food | typeof ResourceEnum.luxury, number>>;

type WorkerAssignmentResolution =
	| { target: 'company'; workerId: CompanyWorker['id']; companyId: string }
	| { target: 'union'; workerId: CompanyWorker['id'] };

interface EffectRuntime {
	lastCost: number;
	awaitingCompanyBuildCost: boolean;
	awaitingChoice: boolean;
	awaitingEventPlacement: boolean;
}

export function applyCardEffects(game: Game, roleName: RoleName, card: ActionCard): AppliedCardEffect[] {
	const results: AppliedCardEffect[] = [];
	const runtime: EffectRuntime = {
		lastCost: 0,
		awaitingCompanyBuildCost: false,
		awaitingChoice: false,
		awaitingEventPlacement: false,
	};
	for (const effect of card.stateEffects) results.push(...applyStateEffect(game, roleName, effect, runtime));
	return results;
}

export function isCardRequirementMet(game: Game, roleName: RoleName, requirement: CardRequirement): boolean {
	switch (requirement.type) {
		case 'policy':
			return requirement.mode === 'all'
				? requirement.policies.every(policy => game.ifPolicy(policy))
				: requirement.policies.some(policy => game.ifPolicy(policy));
		case 'policy-section-count': {
			const policies = requirement.policies ?? (Object.values(PolicyEnum) as PolicyName[]);
			const count = policies.filter(policy => game.data.board.policies[policy] === requirement.section).length;
			return compare(count, requirement.operator, requirement.count);
		}
		case 'proposed-bills':
			return compare(
				Object.values(game.data.board.policyProposals).filter(Boolean).length,
				requirement.operator,
				requirement.count,
			);
		case 'loans': {
			const count = resolveRequirementRoles(game, roleName, requirement.owner).reduce(
				(total, role) => total + (game.data.roles[role].data.resources.money.loans ?? 0),
				0,
			);
			return compare(count, requirement.operator, requirement.count);
		}
		case 'companies': {
			const roles = requirement.owner
				? resolveRequirementRoles(game, roleName, requirement.owner)
				: companyOwnerRoles(game);
			const count = roles.reduce((total, role) => {
				if (role === RoleEnum.workingClass) return total;
				return (
					total +
					game.data.roles[role].data.companies.filter(company => {
						const def = game.getCompanyDefinition(company.id);
						if (requirement.industry === 'agriculture-or-luxury' && !['food', 'luxury'].includes(def.industry))
							return false;
						if (
							requirement.industry &&
							requirement.industry !== 'agriculture-or-luxury' &&
							def.industry !== requirement.industry
						)
							return false;
						if (requirement.operational != null && game.isCompanyOperationalFor(company) !== requirement.operational)
							return false;
						return true;
					}).length
				);
			}, 0);
			return compare(count, requirement.operator, requirement.count);
		}
		case 'round':
			return compare(game.data.round, requirement.operator, requirement.round);
		default:
			return false;
	}
}

export function resolvePendingCardEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: CardEffectResolution,
): AppliedCardEffect[] {
	if ('condition' in effect && effect.condition && !isCardRequirementMet(game, roleName, effect.condition)) {
		return [result(effect, [], 0, false, 'condition not met')];
	}
	if (effect.type === 'policy' && resolution.type === 'policy') {
		return resolvePolicyEffect(game, roleName, effect, resolution);
	}
	if (effect.type === 'choice' && resolution.type === 'choice') {
		return resolveChoiceEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'target-role') {
		return resolveTargetRoleEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'cost') {
		return resolveCostMoneyEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'resource') {
		return resolveResourceEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'resource-combination') {
		return resolveResourceCombinationEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'resource-source-split') {
		return resolveResourceSourceSplitEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'resource-target-split') {
		return resolveResourceTargetSplitEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'money-target-selection') {
		return resolveMoneyTargetSelectionEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'vote-target-split') {
		return resolveVoteTargetSplitEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'card') {
		return resolveCardSelectionEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'event') {
		return resolveEventEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'immediate-vote') {
		return resolveImmediateVoteEffect(game, effect, resolution);
	}
	if (resolution.type === 'storage-resource') {
		return resolveStorageResourceEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'company') {
		return resolveCompanyEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'worker-type') {
		return resolveWorkerTypeEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'worker-assignment') {
		return resolveWorkerAssignmentEffect(game, roleName, effect, resolution);
	}
	if (resolution.type === 'worker-selection') {
		return resolveWorkerSelectionEffect(game, roleName, effect, resolution);
	}
	return [result(effect, [], 0, false, 'resolution not supported')];
}

function applyStateEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	runtime: EffectRuntime,
): AppliedCardEffect[] {
	if ('condition' in effect && effect.condition && !isCardRequirementMet(game, roleName, effect.condition)) {
		return [result(effect, [], 0, false, 'condition not met')];
	}

	if (effect.type === 'choice') {
		runtime.awaitingChoice = true;
		return [result(effect, [], 0, false, 'choice needs table input')];
	}
	if (effect.type === 'money') return applyMoneyEffect(game, roleName, effect, runtime);
	if (effect.type === 'resource') return applyResourceEffect(game, roleName, effect, runtime);
	if (effect.type === 'resource-combination') return applyResourceCombinationEffect(game, roleName, effect);
	if (effect.type === 'victory-points') return applyScoreEffect(game, roleName, effect);
	if (effect.type === 'prosperity') return applyProsperityEffect(game, roleName, effect);
	if (effect.type === 'vote') return applyVoteEffect(game, roleName, effect);
	if (effect.type === 'policy') return applyPolicyEffect(game, roleName, effect);
	if (effect.type === 'state:legitimacy-increment' || effect.type === 'state:legitimacy-decrement') {
		return applyLegitimacyEffect(game, roleName, effect);
	}
	if (effect.type === 'capital') return applyCapitalEffect(game, roleName, effect);
	if (effect.type === 'card') return applyCardEffect(game, roleName, effect, runtime);
	if (effect.type === 'storage') return applyStorageEffect(game, roleName, effect);
	if (effect.type === 'worker') return applyWorkerEffect(game, roleName, effect);
	if (effect.type === 'company') return applyCompanyEffect(game, roleName, effect, runtime);
	if (effect.type === 'event') return applyEventEffect(game, roleName, effect, runtime);
	return [result(effect, [], 0, false, 'effect needs table input')];
}

function applyMoneyEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'money' }>,
	runtime: EffectRuntime,
) {
	const targets = resolveTargetRoles(game, roleName, effect.target);
	const targetRoles = targets.length ? targets : isExternalTarget(effect.target) ? [roleName] : [];
	const sources = resolveSourceRoles(game, roleName, effect.source);
	const amount = resolveAmount(game, roleName, effect.amount, { target: effect.target, cost: runtime.lastCost });

	if (runtime.awaitingCompanyBuildCost && amountUsesCost(effect.amount)) {
		return [result(effect, targets.length ? targets : sources, amount, false, 'company cost needs table input')];
	}
	if (moneyTargetSelectionNeedsInput(effect)) {
		return [
			result(effect, moneyTargetSelectionTargets(game), amount, false, 'money target selection needs table input'),
		];
	}

	if (effect.action === 'provide' || effect.action === 'pay' || effect.action === 'tax') {
		if (!targets.length && !isExternalTarget(effect.target)) {
			return [result(effect, [], amount, false, 'target needs table input')];
		}
		if (!amount) return [result(effect, targets, amount, false, 'zero amount')];
		const benefitTargets = stateBenefitTargets(roleName, targets);
		if (effect.action === 'provide' && benefitTargets.length) {
			for (const target of benefitTargets) {
				addStateBenefit(game, target, { type: 'resource', resource: ResourceEnum.money, amount });
			}
			for (const source of sources) {
				game.data.roles[source].data.resources.money.remove(amount * benefitTargets.length, {
					canTakeLoans: true,
				} as any);
			}
			return effectResultsWithReward(game, roleName, effect.reward, result(effect, benefitTargets, amount, true));
		}
		for (const target of targets) game.data.roles[target].data.resources.money.add(amount);
		for (const source of sources) {
			game.data.roles[source].data.resources.money.remove(amount * Math.max(1, targets.length), {
				canTakeLoans: true,
			} as any);
		}
		return effectResultsWithReward(
			game,
			roleName,
			effect.reward,
			result(effect, targets.length ? targets : sources, amount, true),
		);
	}

	if (!amount && effect.action !== 'take-loan') return [result(effect, targets, amount, false, 'zero amount')];
	for (const target of targetRoles) {
		const money = game.data.roles[target].data.resources.money;
		if (effect.action === 'gain' || effect.action === 'receive') money.add(amount);
		if (effect.action === 'spend') money.remove(amount, { canTakeLoans: true } as any);
		if (effect.action === 'take-loan') money.addLoans(amount);
	}
	if ((effect.action === 'gain' || effect.action === 'receive') && effect.source && !isExternalTarget(effect.source)) {
		for (const source of sources) {
			game.data.roles[source].data.resources.money.remove(amount * targetRoles.length, { canTakeLoans: true } as any);
		}
	}
	return effectResultsWithReward(
		game,
		roleName,
		effect.reward,
		result(effect, targetRoles, amount, targetRoles.length > 0),
	);
}

function applyResourceEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'resource' }>,
	runtime: EffectRuntime,
) {
	if (effect.resource === 'any') return [result(effect, [], 0, false, 'resource choice needs table input')];
	const resource = effect.resource as Resource;
	const targets = resolveTargetRoles(game, roleName, effect.target);
	const targetRoles = targets.length ? targets : isExternalTarget(effect.target) ? [roleName] : [];
	const sources = resolveSourceRoles(game, roleName, effect.source);
	if (resourceSourceSplitNeedsInput(effect)) {
		const purchaseSources = resourcePurchaseSources(game, roleName, effect, resource);
		const amount = resourceSourceSplitLimit(game, roleName, effect, resource, purchaseSources);
		return [result(effect, purchaseSources, amount, false, 'resource source split needs table input')];
	}
	if (resourceTargetSplitNeedsInput(effect)) {
		return [
			result(
				effect,
				resourceTargetSplitTargets(game),
				resourceTargetSplitLimit(game, roleName, effect, resource),
				false,
				'resource target split needs table input',
			),
		];
	}
	if (resourceAmountNeedsInput(effect)) {
		return [result(effect, targets.length ? targets : [resource], 0, false, 'resource amount needs table input')];
	}
	const amount = resolveAmount(game, roleName, effect.amount, {
		resource,
		target: effect.target,
		source: effect.source,
	});
	if (effect.action === 'buy' && amount > resourceTargetStorageLimit(game, roleName, effect, resource)) {
		return [result(effect, targets, amount, false, 'state storage full')];
	}

	if (
		effect.action === 'provide' ||
		effect.action === 'buy' ||
		effect.action === 'receive' ||
		effect.action === 'gain'
	) {
		if (!targets.length && !isExternalTarget(effect.target)) {
			return [result(effect, [], amount, false, 'target needs table input')];
		}
		if (!amount && effect.amount !== 0) return [result(effect, targets, amount, false, 'zero amount')];
		const benefitTargets = stateBenefitTargets(roleName, targets);
		if (effect.action === 'provide' && benefitTargets.length) {
			if (amount) {
				for (const target of benefitTargets) {
					addStateBenefit(game, target, { type: 'resource', resource, amount });
				}
				for (const source of sources)
					game.data.roles[source].data.resources[resource]?.remove(amount * benefitTargets.length);
			}
			return effectResultsWithReward(game, roleName, effect.reward, result(effect, benefitTargets, amount, true));
		}
		for (const target of targets) addRoleResource(game, target, resource, amount, effect.action);
		const foreignMarketCost = foreignMarketBuyCost(game, effect, resource, amount * targetRoles.length);
		if (foreignMarketCost) {
			game.data.roles[roleName].data.resources.money.remove(foreignMarketCost, { canTakeLoans: true } as any);
		}
		if ((effect.action === 'provide' || effect.source) && !isExternalTarget(effect.source)) {
			for (const source of sources) game.data.roles[source].data.resources[resource]?.remove(amount * targets.length);
		}
		if (effect.action === 'buy')
			runtime.lastCost = foreignMarketCost || resourceTradeCost(game, sources[0], resource, amount);
		const note = foreignMarketCost ? `paid ${foreignMarketCost} money` : undefined;
		return effectResultsWithReward(
			game,
			roleName,
			effect.reward,
			result(effect, targets, amount, targets.length > 0, note),
		);
	}

	if (!amount && effect.amount !== 0) return [result(effect, targets, amount, false, 'zero amount')];
	for (const target of targetRoles) {
		const manager = game.data.roles[target].data.resources[resource];
		if (!manager) continue;
		if (
			effect.action === 'spend' ||
			effect.action === 'pay' ||
			effect.action === 'discard' ||
			effect.action === 'sell'
		) {
			manager.remove(amount);
		}
	}
	if (effect.action === 'sell') {
		for (const target of targets) game.data.roles[target].data.resources[resource]?.add(amount);
	}
	return effectResultsWithReward(
		game,
		roleName,
		effect.reward,
		result(effect, targetRoles, amount, targetRoles.length > 0),
	);
}

function applyResourceCombinationEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'resource-combination' }>,
) {
	const targets = resolveTargetRoles(game, roleName, effect.target);
	const amount = resolveResourceCombinationAmount(game, roleName, effect);
	if (!targets.length) return [result(effect, [], amount, false, 'target needs table input')];
	if (!amount) return [result(effect, targets, amount, false, 'zero amount')];
	return [result(effect, targets, amount, false, 'resource combination needs table input')];
}

function resourceAmountNeedsInput(effect: Extract<StateEffect, { type: 'resource' }>) {
	return (
		(effect.action === 'spend' || effect.action === 'provide') &&
		typeof effect.amount === 'object' &&
		effect.amount.type === 'up-to'
	);
}

function addRoleResource(
	game: Game,
	roleName: RoleName,
	resource: Resource,
	amount: number,
	action?: Extract<StateEffect, { type: 'resource' }>['action'],
) {
	if (roleName === RoleEnum.state && resource === ResourceEnum.influence && action === 'gain') {
		game.data.roles.state.data.resources.personalInfluence.add(amount);
		return;
	}
	game.data.roles[roleName].data.resources[resource]?.add(amount);
}

function foreignMarketBuyCost(
	game: Game,
	effect: Extract<StateEffect, { type: 'resource' }>,
	resource: Resource,
	amount: number,
) {
	if (effect.action !== 'buy' || effect.source !== 'foreign-market' || amount <= 0) return 0;
	const price = effect.price ?? foreignMarketPrice(game, resource);
	return price * amount;
}

function foreignMarketPrice(game: Game, resource: Resource) {
	if (resource === ResourceEnum.food || resource === ResourceEnum.luxury) {
		return game.getForeignMarketPrice(resource, { payTarriff: false });
	}
	return 0;
}

function resolveResourceCombinationAmount(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'resource-combination' }>,
) {
	const amount = resolveAmount(game, roleName, effect.amount, { target: effect.target });
	const minimum = Math.max(0, Math.floor(effect.minimumEach ?? 0)) * effect.resources.length;
	return Math.max(amount, minimum);
}

function effectResultsWithReward(
	game: Game,
	roleName: RoleName,
	reward: Extract<StateEffect, { type: 'resource' | 'resource-combination' | 'money' | 'vote' }>['reward'],
	applied: AppliedCardEffect,
) {
	if (!applied.applied || !reward) return [applied];
	if (reward.type === 'targeted-per-amount') {
		const target = applied.targets.find(isPlayerClassRole);
		return effectResultsWithReward(game, roleName, target ? reward.rewards[target] : undefined, applied);
	}
	if (applied.amount <= 0) return [applied];
	if (reward.type === 'legitimacy-fixed') {
		const className = reward.className === 'target' ? applied.targets.find(isPlayerClassRole) : reward.className;
		if (!className) return [applied];
		const rewardEffect = {
			type: 'state:legitimacy-increment',
			className,
			value: reward.amount,
		} satisfies Extract<StateEffect, { type: 'state:legitimacy-increment' }>;
		return [applied, ...applyLegitimacyEffect(game, roleName, rewardEffect)];
	}
	const rewardAmount = Math.floor(applied.amount / (reward.divisor ?? 1)) * reward.amount;
	if (rewardAmount <= 0) return [applied];
	if (reward.type === 'victory-points-per-amount') {
		const rewardEffect = {
			type: 'victory-points',
			action: 'gain',
			amount: rewardAmount,
			target: reward.target ?? 'self',
		} satisfies Extract<StateEffect, { type: 'victory-points' }>;
		return [applied, ...applyScoreEffect(game, roleName, rewardEffect)];
	}
	if (reward.type === 'legitimacy-per-amount') {
		const className = reward.className === 'target' ? applied.targets.find(isPlayerClassRole) : reward.className;
		if (!className) return [applied];
		const rewardEffect = {
			type: 'state:legitimacy-increment',
			className,
			value: rewardAmount,
		} satisfies Extract<StateEffect, { type: 'state:legitimacy-increment' }>;
		return [applied, ...applyLegitimacyEffect(game, roleName, rewardEffect)];
	}
	return [applied];
}

function applyScoreEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'victory-points' }>) {
	const targets = resolveTargetRoles(game, roleName, effect.target);
	const amount = resolveAmount(game, roleName, effect.amount, { target: effect.target });
	for (const target of targets) game.data.roles[target].data.score += effect.action === 'lose' ? -amount : amount;
	return [result(effect, targets, amount, targets.length > 0)];
}

function resolveMoneyTargetSelectionEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'money-target-selection' }>,
) {
	if (effect.type !== 'money' || effect.action !== 'provide' || !effect.targetCount || effect.target !== 'any') {
		return [result(effect, [], 0, false, 'money target selection not applicable')];
	}
	const allowedTargets = new Set(moneyTargetSelectionTargets(game));
	const targets = Array.from(new Set(resolution.targets)).filter(target => allowedTargets.has(target));
	const amount = resolveAmount(game, roleName, effect.amount, { target: effect.target });
	if (targets.length !== effect.targetCount) {
		return [result(effect, targets, amount, false, 'money target count mismatch')];
	}

	const sources = resolveSourceRoles(game, roleName, effect.source);
	for (const target of targets)
		addStateBenefit(game, target, { type: 'resource', resource: ResourceEnum.money, amount });
	for (const source of sources) {
		game.data.roles[source].data.resources.money.remove(amount * targets.length, { canTakeLoans: true } as any);
	}

	return targets.flatMap(target =>
		effectResultsWithReward(game, roleName, effect.reward, result(effect, [target], amount, true)),
	);
}

function moneyTargetSelectionNeedsInput(effect: Extract<StateEffect, { type: 'money' }>) {
	return effect.action === 'provide' && effect.target === 'any' && typeof effect.targetCount === 'number';
}

function moneyTargetSelectionTargets(game: Game): PlayerClass[] {
	return game.activeRoleNames.filter(isPlayerClassRole);
}

function applyProsperityEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'prosperity' }>) {
	const targets = resolveTargetRoles(game, roleName, effect.target).filter(
		role => role === RoleEnum.workingClass || role === RoleEnum.middleClass,
	);
	const amount = resolveAmount(game, roleName, effect.amount, { target: effect.target });
	for (const target of targets) {
		const role = game.data.roles[target];
		for (let i = 0; i < amount; ++i) {
			if (effect.action === 'gain') role.increaseProsperity();
			else role.data.prosperityIndex.remove(1);
		}
	}
	return [result(effect, targets, amount, targets.length > 0)];
}

function applyVoteEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'vote' }>) {
	const amount = resolveAmount(game, roleName, effect.amount ?? 0, { target: effect.target });
	if (effect.action === 'immediate-vote') {
		const proposals = Object.entries(game.data.board.policyProposals)
			.filter((entry): entry is [PolicyName, { role: RoleName; value: PolicyValue }] => !!entry[1])
			.map(([policy]) => policy);
		return [result(effect, proposals, amount || 1, false, 'immediate vote needs table input')];
	}
	const targets = effect.target === 'bag' ? [roleName] : resolveTargetRoles(game, roleName, effect.target);
	if (effect.action === 'draw-cubes' || effect.action === 'reveal-cubes') {
		const drawn = game.drawVotingCubes(amount);
		game.data.board.revealedVotingCubes.push(...drawn);
		return [result(effect, drawn, drawn.length, true)];
	}
	if (effect.action === 'return-cubes') {
		const count = effect.amount === 'all' ? game.data.board.revealedVotingCubes.length : amount;
		const returning = game.data.board.revealedVotingCubes.splice(0, count);
		for (const cube of returning) game.data.board.votingCubeBag[cube] += 1;
		return [result(effect, returning, returning.length, true)];
	}
	if (effect.action === 'replace-cubes') {
		const count = Math.min(amount, game.data.board.revealedVotingCubes.length);
		const replaced = game.data.board.revealedVotingCubes.splice(0, count);
		for (const cube of replaced) returnVotingCubeToAvailable(game, cube);
		const added = addVotingCubesToRevealed(game, roleName, count);
		return [result(effect, [...replaced, ...added], added.length, added.length > 0)];
	}
	if (effect.action !== 'add-cubes' && effect.action !== 'remove-cubes') {
		return [result(effect, targets, amount, false, 'vote effect needs table input')];
	}
	if (effect.action === 'add-cubes' && effect.split && effect.target === 'any') {
		return [result(effect, voteSplitTargets(game), amount, false, 'vote target split needs table input')];
	}
	if (!targets.length && effect.target === 'any')
		return [result(effect, [], amount, false, 'target needs table input')];
	if (effect.action === 'remove-cubes' && effect.target === 'bag' && game.data.board.revealedVotingCubes.length) {
		const removed = game.data.board.revealedVotingCubes.splice(0, amount);
		for (const cube of removed) returnVotingCubeToAvailable(game, cube);
		return [result(effect, removed, removed.length, true)];
	}
	const benefitTargets = stateBenefitTargets(roleName, targets);
	if (effect.action === 'add-cubes' && benefitTargets.length) {
		let totalProvided = 0;
		for (const target of benefitTargets) {
			const role = game.data.roles[target] as typeof game.data.roles.workingClass;
			const toProvide = Math.min(amount, role.data.availableVotingCubes);
			role.data.availableVotingCubes -= toProvide;
			totalProvided += toProvide;
			if (toProvide) addStateBenefit(game, target, { type: 'voting-cube', amount: toProvide });
		}
		return [result(effect, benefitTargets, totalProvided, totalProvided > 0)];
	}
	for (const target of targets) {
		if (target === RoleEnum.state) continue;
		const role = game.data.roles[target] as typeof game.data.roles.workingClass;
		if (effect.action === 'add-cubes') {
			const toAdd = Math.min(amount, role.data.availableVotingCubes);
			role.data.availableVotingCubes -= toAdd;
			game.data.board.votingCubeBag[target] += toAdd;
		} else {
			const toRemove = Math.min(amount, game.data.board.votingCubeBag[target]);
			game.data.board.votingCubeBag[target] -= toRemove;
			role.data.availableVotingCubes += toRemove;
		}
	}
	return [result(effect, targets, amount, targets.length > 0)];
}

function resolveImmediateVoteEffect(
	game: Game,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'immediate-vote' }>,
) {
	if (effect.type !== 'vote' || effect.action !== 'immediate-vote') {
		return [result(effect, [resolution.policy], 0, false, 'immediate vote not applicable')];
	}
	if (!game.data.board.policyProposals[resolution.policy]) {
		return [result(effect, [resolution.policy], 0, false, 'proposed bill not found')];
	}
	const revealed = game.data.board.revealedVotingCubes.length
		? game.data.board.revealedVotingCubes.splice(0)
		: undefined;
	const vote = game.resolveElection(
		resolution.policy,
		{
			preferences: resolution.preferences ?? {},
			influence: resolution.influence ?? {},
		},
		{ drawnCubes: revealed },
	);
	if (!vote) return [result(effect, [resolution.policy], 0, false, 'proposed bill not found')];
	const note = `${vote.passed ? 'passed' : 'failed'} ${vote.favor}-${vote.against}`;
	return [result(effect, [resolution.policy], vote.drawn.length, true, note)];
}

function resolveVoteTargetSplitEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'vote-target-split' }>,
) {
	if (effect.type !== 'vote' || effect.action !== 'add-cubes' || !effect.split) {
		return [result(effect, [], 0, false, 'vote target split not applicable')];
	}
	const amount = resolveAmount(game, roleName, effect.amount ?? 0, { target: effect.target });
	const targets = voteSplitTargets(game);
	const amounts = Object.fromEntries(
		targets.map(target => [target, Math.max(0, Math.floor(resolution.amounts[target] ?? 0))]),
	) as Partial<Record<PlayerClass, number>>;
	const totalAmount = targets.reduce((total, target) => total + (amounts[target] ?? 0), 0);
	if (totalAmount !== amount) return [result(effect, targets, totalAmount, false, 'vote target split total mismatch')];
	if (targets.some(target => (amounts[target] ?? 0) > game.data.roles[target].data.availableVotingCubes)) {
		return [result(effect, targets, totalAmount, false, 'vote target split exceeds available')];
	}

	const results: AppliedCardEffect[] = [];
	for (const target of targets) {
		const targetAmount = amounts[target] ?? 0;
		if (!targetAmount) continue;
		game.data.roles[target].data.availableVotingCubes -= targetAmount;
		addStateBenefit(game, target, { type: 'voting-cube', amount: targetAmount });
		results.push(
			...effectResultsWithReward(game, roleName, effect.reward, result(effect, [target], targetAmount, true)),
		);
	}
	return results.length ? results : [result(effect, targets, totalAmount, false, 'zero amount')];
}

function voteSplitTargets(game: Game): PlayerClass[] {
	return game.activeRoleNames.filter(isPlayerClassRole);
}

function addVotingCubesToRevealed(game: Game, roleName: RoleName, amount: number) {
	if (roleName === RoleEnum.state) return [];
	const cubeRole = roleName as RoleNameNoState;
	const role = game.data.roles[cubeRole] as typeof game.data.roles.workingClass;
	const toAdd = Math.min(amount, role.data.availableVotingCubes);
	role.data.availableVotingCubes -= toAdd;
	const cubes = Array.from({ length: toAdd }, () => cubeRole);
	game.data.board.revealedVotingCubes.push(...cubes);
	return cubes;
}

function returnVotingCubeToAvailable(game: Game, roleName: RoleNameNoState) {
	const role = game.data.roles[roleName] as typeof game.data.roles.workingClass;
	role.data.availableVotingCubes += 1;
}

function applyPolicyEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'policy' }>) {
	if (effect.action === 'block-proposals') {
		return [result(effect, Object.values(PolicyEnum), 0, false, 'policy choice needs table input')];
	}
	if (effect.action === 'discard-proposal') {
		return [result(effect, discardablePolicyProposals(game, roleName), 0, false, 'policy choice needs table input')];
	}
	const target = effect.value != null ? policyValue(effect.policy, effect.value) : null;
	if (!target) return [result(effect, [], 0, false, 'policy choice needs table input')];
	if (effect.action === 'change') game.applyPolicyChange(target.policy, target.value);
	if (effect.action === 'propose') {
		const proposer = policyProposer(game, roleName, effect);
		if (!proposer) return [result(effect, [target.policy], target.value, false, 'proposal role not found')];
		if (game.data.board.policyProposalLocks[target.policy]) {
			return [result(effect, [target.policy], target.value, false, 'policy proposal blocked')];
		}
		game.data.board.policyProposals[target.policy] = { role: proposer, value: target.value };
	}
	return [result(effect, [target.policy], target.value, effect.action === 'change' || effect.action === 'propose')];
}

function resolvePolicyEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'policy' }>,
	resolution: Extract<CardEffectResolution, { type: 'policy' }>,
) {
	if (effect.policy && effect.policy !== resolution.policy) {
		return [result(effect, [resolution.policy], resolution.value, false, 'wrong policy')];
	}
	if (!isPolicyMoveAllowed(game, roleName, effect, resolution.policy, resolution.value)) {
		return [result(effect, [resolution.policy], resolution.value, false, 'illegal policy move')];
	}
	if (effect.action === 'change') {
		game.applyPolicyChange(resolution.policy, resolution.value);
		return [result(effect, [resolution.policy], resolution.value, true)];
	}
	if (effect.action === 'block-proposals') {
		game.data.board.policyProposalLocks[resolution.policy] = roleName;
		return [result(effect, [resolution.policy], game.data.board.policies[resolution.policy], true)];
	}
	if (effect.action === 'discard-proposal') {
		const proposal = game.data.board.policyProposals[resolution.policy];
		if (!proposal) return [result(effect, [resolution.policy], 0, false, 'policy proposal not found')];
		if (proposal.role === roleName) return [result(effect, [resolution.policy], 0, false, 'own proposal not eligible')];
		game.data.board.lastDiscardedPolicyProposal = { policy: resolution.policy, ...proposal };
		delete game.data.board.policyProposals[resolution.policy];
		return [result(effect, [resolution.policy], proposal.value, true, `discarded ${proposal.role}`)];
	}
	if (effect.action === 'propose') {
		if (game.data.board.policyProposals[resolution.policy]) {
			return [result(effect, [resolution.policy], resolution.value, false, 'policy already proposed')];
		}
		if (game.data.board.policyProposalLocks[resolution.policy]) {
			return [result(effect, [resolution.policy], resolution.value, false, 'policy proposal blocked')];
		}
		if (resolution.immediateVote && effect.immediateVoteAllowed === false) {
			return [result(effect, [resolution.policy], resolution.value, false, 'immediate vote not allowed')];
		}
		if (resolution.immediateVote && policyImmediateVoteInfluence(game, roleName) < 1) {
			return [result(effect, [resolution.policy], resolution.value, false, 'immediate vote influence unavailable')];
		}
		const proposer = policyProposer(game, roleName, effect);
		if (!proposer) return [result(effect, [resolution.policy], resolution.value, false, 'proposal role not found')];
		game.data.board.policyProposals[resolution.policy] = { role: proposer, value: resolution.value };
		if (resolution.immediateVote) {
			removePolicyImmediateVoteInfluence(game, roleName);
			const vote = game.resolveElection(resolution.policy, {
				preferences: resolution.preferences ?? {},
				influence: resolution.influence ?? {},
			});
			const note = vote
				? `immediate vote ${vote.passed ? 'passed' : 'failed'} ${vote.favor}-${vote.against}`
				: undefined;
			return [result(effect, [resolution.policy], resolution.value, true, note)];
		}
		return [result(effect, [resolution.policy], resolution.value, true)];
	}
	return [result(effect, [resolution.policy], resolution.value, false, 'policy action not supported')];
}

function discardablePolicyProposals(game: Game, roleName: RoleName) {
	return Object.entries(game.data.board.policyProposals)
		.filter((entry): entry is [PolicyName, { role: RoleName; value: PolicyValue }] => {
			const [, proposal] = entry;
			return !!proposal && proposal.role !== roleName;
		})
		.map(([policy]) => policy);
}

function policyProposer(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'policy' }>) {
	if (!effect.proposer || effect.proposer === 'self') return roleName;
	if (effect.proposer === 'last-discarded-proposal-owner') {
		return game.data.board.lastDiscardedPolicyProposal?.role ?? null;
	}
	const roles = resolveTargetRoles(game, roleName, effect.proposer);
	return roles.length === 1 ? roles[0] : null;
}

function policyImmediateVoteInfluence(game: Game, roleName: RoleName) {
	return roleName === RoleEnum.state
		? game.data.roles.state.data.resources.personalInfluence.value
		: game.data.roles[roleName].data.resources.influence.value;
}

function removePolicyImmediateVoteInfluence(game: Game, roleName: RoleName) {
	if (roleName === RoleEnum.state) {
		game.data.roles.state.data.resources.personalInfluence.remove(1);
	} else {
		game.data.roles[roleName].data.resources.influence.remove(1);
	}
}

function isPolicyMoveAllowed(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'policy' }>,
	policy: PolicyName,
	value: PolicyValue,
) {
	if (effect.action === 'block-proposals') return true;
	if (effect.action === 'discard-proposal') {
		const proposal = game.data.board.policyProposals[policy];
		return !!proposal && proposal.role !== roleName;
	}
	const current = game.data.board.policies[policy];
	if (current === value) return false;
	if (effect.placement === 'any-section') return true;
	return Math.abs(current - value) === 1;
}

function resolveChoiceEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'choice' }>,
	resolution: Extract<CardEffectResolution, { type: 'choice' }>,
) {
	const option = effect.options[resolution.optionIndex];
	if (!option) return [result(effect, [], resolution.optionIndex, false, 'choice option not found')];
	if (isAmbiguousSingleOptionChoice(effect))
		return [result(effect, [], resolution.optionIndex, false, 'choice needs more detail')];
	if (isExportCardChoice(effect)) {
		if (!isExportCardReplacementChoice(option)) {
			const discarded = game.data.board.revealedCards.foreignMarket.splice(0);
			return [result(effect, discarded, discarded.length, true, option)];
		}
		const revealed = game.data.board.revealedCards.foreignMarket;
		const cardId = resolution.cardId ?? revealed[0];
		if (!cardId || !revealed.includes(cardId)) {
			return [result(effect, [], resolution.optionIndex, false, 'revealed export card not found')];
		}
		game.data.board.foreignMarketCard = cardId as typeof game.data.board.foreignMarketCard;
		game.data.board.revealedCards.foreignMarket = [];
		return [result(effect, [cardId], 1, true, option)];
	}
	const stateEffects = choiceStateEffects(effect, resolution.optionIndex);
	const runtime: EffectRuntime = {
		lastCost: 0,
		awaitingCompanyBuildCost: false,
		awaitingChoice: false,
		awaitingEventPlacement: false,
	};
	return [
		result(effect, [], resolution.optionIndex, true, option),
		...stateEffects.flatMap(stateEffect => applyStateEffect(game, roleName, stateEffect, runtime)),
	];
}

function choiceStateEffects(effect: Extract<StateEffect, { type: 'choice' }>, optionIndex: number) {
	if (effect.branches?.length) return effect.branches[optionIndex] ?? [];
	const stateEffects = effect.stateEffects ?? [];
	if (effect.options.length === stateEffects.length)
		return stateEffects[optionIndex] ? [stateEffects[optionIndex]] : [];
	if (effect.options.length === 1) return stateEffects;
	return stateEffects[optionIndex] ? [stateEffects[optionIndex]] : [];
}

function isAmbiguousSingleOptionChoice(effect: Extract<StateEffect, { type: 'choice' }>) {
	const stateEffects = effect.stateEffects ?? [];
	if (effect.options.length !== 1 || stateEffects.length < 2) return false;
	const [first] = stateEffects;
	return stateEffects.every(stateEffect => effectFamily(stateEffect) === effectFamily(first));
}

function effectFamily(effect: StateEffect) {
	return `${effect.type}:${'action' in effect ? effect.action : ''}`;
}

function isExportCardReplacementChoice(option: string) {
	const normalized = option.toLowerCase();
	return normalized.includes('replace') && normalized.includes('export card');
}

function isExportCardChoice(effect: Extract<StateEffect, { type: 'choice' }>) {
	return effect.options.some(option => {
		const normalized = option.toLowerCase();
		return normalized.includes('export card') && normalized.includes('replace');
	});
}

function resolveTargetRoleEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'target-role' }>,
) {
	if (!isActivePlayerClass(game, resolution.role)) {
		return [result(effect, [resolution.role], 0, false, 'target class not active')];
	}

	const runtime: EffectRuntime = {
		lastCost: 0,
		awaitingCompanyBuildCost: false,
		awaitingChoice: false,
		awaitingEventPlacement: false,
	};
	if (effect.type === 'state:legitimacy-increment' || effect.type === 'state:legitimacy-decrement') {
		if (effect.className !== 'chosen')
			return [result(effect, [resolution.role], 0, false, 'target class not applicable')];
		return applyLegitimacyEffect(game, roleName, {
			...effect,
			className: resolution.role,
			value: resolveChosenAmountTarget(effect.value, resolution.role),
		});
	}
	if (effect.type === 'money' && effect.target === 'any') {
		return applyMoneyEffect(
			game,
			roleName,
			{
				...effect,
				target: resolution.role,
				amount: resolveChosenAmountTarget(effect.amount, resolution.role),
			},
			runtime,
		);
	}
	if (effect.type === 'resource' && effect.target === 'any') {
		return applyResourceEffect(
			game,
			roleName,
			{
				...effect,
				target: resolution.role,
				amount: resolveChosenAmountTarget(effect.amount, resolution.role),
			},
			runtime,
		);
	}
	if (effect.type === 'resource-combination' && effect.target === 'any') {
		return applyResourceCombinationEffect(game, roleName, {
			...effect,
			target: resolution.role,
			amount: resolveChosenAmountTarget(effect.amount, resolution.role),
		});
	}
	if (effect.type === 'vote' && effect.target === 'any') {
		return applyVoteEffect(game, roleName, {
			...effect,
			target: resolution.role,
			amount: effect.amount ? resolveChosenAmountTarget(effect.amount, resolution.role) : effect.amount,
		});
	}
	return [result(effect, [resolution.role], 0, false, 'target class not applicable')];
}

function resolveResourceEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'resource' }>,
) {
	if (effect.type !== 'resource') {
		return [result(effect, [resolution.resource], 0, false, 'resource choice not applicable')];
	}
	const resource = effect.resource === 'any' ? resolution.resource : effect.resource;
	if (!isResourceName(resource)) return [result(effect, [String(resource)], 0, false, 'resource not found')];
	const resolvedEffect: Extract<StateEffect, { type: 'resource' }> = { ...effect, resource };
	if (typeof resolution.amount === 'number') resolvedEffect.amount = Math.max(0, Math.floor(resolution.amount));
	if (effect.source === 'any') {
		if (!resolution.source) return [result(effect, [resource], 0, false, 'resource source needs table input')];
		resolvedEffect.source = resolution.source as Extract<StateEffect, { type: 'resource' }>['source'];
	}
	if (effect.target === 'any' && resolution.target) {
		resolvedEffect.target = resolution.target as Extract<StateEffect, { type: 'resource' }>['target'];
	}
	return applyResourceEffect(game, roleName, resolvedEffect, {
		lastCost: 0,
		awaitingCompanyBuildCost: false,
		awaitingChoice: false,
		awaitingEventPlacement: false,
	});
}

function resolveResourceCombinationEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'resource-combination' }>,
) {
	if (effect.type !== 'resource-combination') {
		return [result(effect, [], 0, false, 'resource combination not applicable')];
	}
	const resources = effect.resources.filter(isResourceName);
	if (resources.length !== effect.resources.length) return [result(effect, [], 0, false, 'resource not found')];
	const targets = resolveTargetRoles(game, roleName, effect.target);
	const amount = resolveResourceCombinationAmount(game, roleName, effect);
	if (!targets.length) return [result(effect, [], amount, false, 'target needs table input')];
	const amounts = Object.fromEntries(
		resources.map(resource => [resource, Math.max(0, Math.floor(resolution.amounts[resource] ?? 0))]),
	) as Partial<Record<Resource, number>>;
	const provided = resources.reduce((total, resource) => total + (amounts[resource] ?? 0), 0);
	if (provided !== amount) return [result(effect, targets, provided, false, 'resource combination total mismatch')];
	const minimumEach = amount > 0 ? Math.max(0, Math.floor(effect.minimumEach ?? 0)) : 0;
	if (resources.some(resource => (amounts[resource] ?? 0) < minimumEach)) {
		return [result(effect, targets, provided, false, 'resource combination minimum not met')];
	}
	const benefitTargets = stateBenefitTargets(roleName, targets);
	if (effect.action === 'provide' && benefitTargets.length) {
		for (const target of benefitTargets) {
			for (const resource of resources) {
				const resourceAmount = amounts[resource] ?? 0;
				if (resourceAmount) addStateBenefit(game, target, { type: 'resource', resource, amount: resourceAmount });
			}
		}
		for (const resource of resources) {
			const resourceAmount = amounts[resource] ?? 0;
			if (resourceAmount) {
				game.data.roles[roleName].data.resources[resource]?.remove(resourceAmount * benefitTargets.length);
			}
		}
		return effectResultsWithReward(game, roleName, effect.reward, result(effect, benefitTargets, amount, true));
	}
	for (const target of targets) {
		for (const resource of resources) {
			const resourceAmount = amounts[resource] ?? 0;
			if (resourceAmount) game.data.roles[target].data.resources[resource]?.add(resourceAmount);
		}
	}
	for (const resource of resources) {
		const resourceAmount = amounts[resource] ?? 0;
		if (resourceAmount) game.data.roles[roleName].data.resources[resource]?.remove(resourceAmount * targets.length);
	}
	return effectResultsWithReward(game, roleName, effect.reward, result(effect, targets, amount, targets.length > 0));
}

function resolveResourceSourceSplitEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'resource-source-split' }>,
) {
	if (effect.type !== 'resource' || effect.action !== 'buy' || !isResourceName(effect.resource)) {
		return [result(effect, [], 0, false, 'resource source split not applicable')];
	}
	const resource = effect.resource;
	const sources = resourcePurchaseSources(game, roleName, effect, resource);
	const limit = resourceSourceSplitLimit(game, roleName, effect, resource, sources);
	const amounts = Object.fromEntries(
		sources.map(source => [source, Math.max(0, Math.floor(resolution.amounts[source] ?? 0))]),
	) as Partial<Record<RoleName, number>>;
	const totalAmount = sources.reduce((total, source) => total + (amounts[source] ?? 0), 0);
	if (!totalAmount) return [result(effect, sources, totalAmount, false, 'zero amount')];
	if (totalAmount > limit) return [result(effect, sources, totalAmount, false, 'resource source split exceeds limit')];
	if (sources.some(source => (amounts[source] ?? 0) > resourceAvailable(game, source, resource))) {
		return [result(effect, sources, totalAmount, false, 'resource source split exceeds available')];
	}

	const targets = resolveTargetRoles(game, roleName, effect.target);
	const targetRoles = targets.length ? targets : [roleName];
	let totalCost = 0;
	const results: AppliedCardEffect[] = [];
	for (const source of sources) {
		const amount = amounts[source] ?? 0;
		if (!amount) continue;
		const cost = resourceTradeCost(game, source, resource, amount);
		totalCost += cost;
		game.data.roles[source].data.resources[resource]?.remove(amount);
		game.data.roles[source].data.resources.money.add(cost);
		for (const target of targetRoles) game.data.roles[target].data.resources[resource]?.add(amount);
		results.push(
			...effectResultsWithReward(
				game,
				roleName,
				effect.reward,
				result(effect, [source], amount, true, cost ? `paid ${cost} money` : undefined),
			),
		);
	}
	if (totalCost) game.data.roles[roleName].data.resources.money.remove(totalCost, { canTakeLoans: true } as any);
	return results.length ? results : [result(effect, sources, totalAmount, false, 'zero amount')];
}

function resolveResourceTargetSplitEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'resource-target-split' }>,
) {
	if (effect.type !== 'resource' || effect.action !== 'provide' || !effect.split) {
		return [result(effect, [], 0, false, 'resource target split not applicable')];
	}
	const resource = effect.resource === 'any' ? resolution.resource : effect.resource;
	if (!isResourceName(resource)) return [result(effect, [String(resource)], 0, false, 'resource not found')];
	const targets = resourceTargetSplitTargets(game);
	const limit = resourceTargetSplitLimit(game, roleName, { ...effect, resource }, resource);
	const amounts = Object.fromEntries(
		targets.map(target => [target, Math.max(0, Math.floor(resolution.amounts[target] ?? 0))]),
	) as Partial<Record<PlayerClass, number>>;
	const totalAmount = targets.reduce((total, target) => total + (amounts[target] ?? 0), 0);
	if (totalAmount > limit) return [result(effect, targets, totalAmount, false, 'resource target split exceeds limit')];

	const sources = resolveSourceRoles(game, roleName, effect.source);
	if (totalAmount) {
		for (const source of sources) game.data.roles[source].data.resources[resource]?.remove(totalAmount);
	}

	const results: AppliedCardEffect[] = [];
	for (const target of targets) {
		const amount = amounts[target] ?? 0;
		if (!amount) continue;
		addStateBenefit(game, target, { type: 'resource', resource, amount });
		results.push(...effectResultsWithReward(game, roleName, effect.reward, result(effect, [target], amount, true)));
	}
	return results.length ? results : [result(effect, targets, 0, true)];
}

function resourceSourceSplitNeedsInput(effect: Extract<StateEffect, { type: 'resource' }>) {
	return (
		effect.action === 'buy' &&
		effect.source === 'other' &&
		typeof effect.amount === 'object' &&
		effect.amount.type === 'up-to'
	);
}

function resourceTargetSplitNeedsInput(effect: Extract<StateEffect, { type: 'resource' }>) {
	return (
		effect.action === 'provide' && effect.target === 'any' && effect.split === true && isResourceName(effect.resource)
	);
}

function resourceTargetSplitTargets(game: Game): PlayerClass[] {
	return game.activeRoleNames.filter(isPlayerClassRole);
}

function resourceTargetSplitLimit(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'resource' }>,
	resource: Resource,
) {
	return Math.max(
		0,
		resolveAmount(game, roleName, effect.amount, { resource, target: effect.target, source: effect.source }),
	);
}

function resourcePurchaseSources(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'resource' }>,
	resource: Resource,
) {
	return resolveSourceRoles(game, roleName, effect.source)
		.filter(source => source !== roleName)
		.filter(source => roleCanPriceResource(game, source, resource))
		.filter(source => resourceAvailable(game, source, resource) > 0);
}

function resourceSourceSplitLimit(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'resource' }>,
	resource: Resource,
	sources: RoleName[],
) {
	const limit = resolveAmount(game, roleName, effect.amount, {
		resource,
		target: effect.target,
		source: effect.source,
	});
	const available = sources.reduce((total, source) => total + resourceAvailable(game, source, resource), 0);
	const targetStorage = resourceTargetStorageLimit(game, roleName, effect, resource);
	return Math.max(0, Math.min(limit, available, targetStorage));
}

function resourceAvailable(game: Game, roleName: RoleName, resource: Resource) {
	return game.data.roles[roleName].data.resources[resource]?.value ?? 0;
}

function resourceTargetStorageLimit(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'resource' }>,
	resource: Resource,
) {
	if (!isStateStorageResource(resource)) return Number.POSITIVE_INFINITY;
	const targets = resolveTargetRoles(game, roleName, effect.target);
	const targetRoles = targets.length ? targets : [roleName];
	return targetRoles.includes(RoleEnum.state) ? game.getStateResourceAvailable(resource) : Number.POSITIVE_INFINITY;
}

function isStateStorageResource(resource: Resource): resource is CompanyTradeableResource {
	return resource !== ResourceEnum.money;
}

function roleCanPriceResource(game: Game, roleName: RoleName, resource: Resource) {
	const role = game.data.roles[roleName] as any;
	return typeof role.getPrice === 'function' && Number.isFinite(role.getPrice(resource));
}

function resolveCostMoneyEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'cost' }>,
) {
	if (effect.type !== 'money' || !amountUsesCost(effect.amount)) {
		return [result(effect, [], resolution.cost, false, 'cost payment not applicable')];
	}
	return applyMoneyEffect(game, roleName, effect, {
		lastCost: Math.max(0, Math.floor(resolution.cost || 0)),
		awaitingCompanyBuildCost: false,
		awaitingChoice: false,
		awaitingEventPlacement: false,
	});
}

function resolveStorageResourceEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'storage-resource' }>,
) {
	if (effect.type !== 'storage' || effect.resource !== 'any') {
		return [result(effect, [resolution.resource], 0, false, 'storage resource not applicable')];
	}
	return applyStorageEffect(game, roleName, { ...effect, resource: resolution.resource });
}

function resolveCompanyEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'company' }>,
) {
	if (effect.type !== 'company') {
		return [result(effect, [resolution.companyId], 0, false, 'company action not applicable')];
	}
	if (effect.action === 'build') return resolveCompanyBuildEffect(game, roleName, effect, resolution.companyId);
	if (effect.action === 'transfer') return resolveCompanyTransferEffect(game, roleName, effect, resolution.companyId);
	const { roleName: owner, company } = game.getCompanyById(resolution.companyId);
	if (!isCompanyEffectTarget(game, roleName, effect.target, owner)) {
		return [result(effect, [resolution.companyId], 0, false, 'wrong company owner')];
	}
	const amount = resolveAmount(game, roleName, effect.amount ?? 1, { target: effect.target });
	if (effect.action === 'produce') {
		for (let i = 0; i < amount; ++i) game.produceCompanyById(resolution.companyId);
		return [result(effect, [resolution.companyId], amount, true)];
	}
	if (effect.action === 'adjust-wages') {
		const wages = companyWageFromAmount(amount);
		if (!wages) return [result(effect, [resolution.companyId], amount, false, 'wage level not supported')];
		const isHigher = Number(wages.slice(1)) > Number(company.wages.slice(1));
		company.wages = wages;
		if (isHigher) {
			for (const workerId of company.workers) game.getWorkerById(workerId).worker.committed = true;
		}
		return [result(effect, [resolution.companyId], amount, true)];
	}
	if (effect.action === 'strike') {
		company.strike = true;
		return [result(effect, [resolution.companyId], amount, true)];
	}
	if (effect.action === 'add-automation') {
		if (owner !== RoleEnum.capitalist) return [result(effect, [resolution.companyId], amount, false, 'not capitalist')];
		const def = game.getCompanyDefinition(company.id);
		if (def.fullyAutomated || company.automationToken) {
			return [result(effect, [resolution.companyId], amount, false, 'company already automated')];
		}
		if (game.data.roles.capitalist.data.automationTokens < 1) {
			return [result(effect, [resolution.companyId], amount, false, 'no automation token')];
		}
		company.automationToken = true;
		game.data.roles.capitalist.data.automationTokens -= 1;
		return [result(effect, [resolution.companyId], 1, true)];
	}
	if (effect.action === 'sell') {
		if (owner !== RoleEnum.middleClass && owner !== RoleEnum.capitalist) {
			return [result(effect, [resolution.companyId], amount, false, 'company owner cannot sell')];
		}
		if (company.workers.some(workerId => game.getWorkerById(workerId).worker.committed)) {
			return [result(effect, [resolution.companyId], amount, false, 'company has committed workers')];
		}
		for (const workerId of company.workers) game.getWorkerById(workerId).worker.company = null;
		company.workers = [];
		const ownerData = game.data.roles[owner].data;
		ownerData.resources.money.add(game.getCompanyDefinition(company.id).cost);
		if (owner === RoleEnum.capitalist && company.automationToken) {
			game.data.roles.capitalist.data.automationTokens += 1;
			company.automationToken = false;
		}
		ownerData.companies = ownerData.companies.filter(item => item.id !== company.id);
		game.settleWorkerPlacement();
		return [result(effect, [resolution.companyId], 1, true)];
	}
	return [result(effect, [resolution.companyId], amount, false, 'company action not applicable')];
}

function resolveCompanyBuildEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'company' }>,
	companyId: string,
) {
	const owners = companyEffectTargets(game, roleName, effect.target).filter(
		owner => owner === RoleEnum.middleClass || owner === RoleEnum.capitalist,
	);
	const owner = owners.find(item => game.data.roles[item].data.companyMarket.includes(companyId));
	if (!owner) return [result(effect, [companyId], 0, false, 'company is not in market')];
	const ownerData = game.data.roles[owner].data;
	const capacity = owner === RoleEnum.capitalist ? 12 : 8;
	const def = game.getCompanyDefinition(companyId);
	if (ownerData.companies.length >= capacity) return [result(effect, [companyId], 0, false, 'company board full')];
	if (effect.minimumCost != null && def.cost < effect.minimumCost) {
		return [result(effect, [companyId], 0, false, 'company cost below minimum')];
	}
	const autoAssignedWorkers = autoAssignedCompanyBuildWorkers(game, owner, companyId, effect);
	if (!autoAssignedWorkers) {
		return [result(effect, [companyId], 0, false, 'required workers unavailable')];
	}
	if (!companyMatchesIndustry(game, companyId, effect.industry)) {
		return [result(effect, [companyId], 0, false, 'wrong company industry')];
	}
	ownerData.companyMarket = ownerData.companyMarket.filter(id => id !== companyId);
	ownerData.companies.push({
		id: companyId,
		workers: [],
		wages: game.getWageId(),
	});
	if (autoAssignedWorkers.length) {
		game.assignWorkers(autoAssignedWorkers.map(workerId => ({ target: 'company', workerId, companyId })));
	}
	return [result(effect, [companyId], 1, true)];
}

function autoAssignedCompanyBuildWorkers(
	game: Game,
	owner: RoleNameNoState,
	companyId: string,
	effect: Extract<StateEffect, { type: 'company' }>,
) {
	if (!effect.autoAssignRequiredWorkers || owner !== RoleEnum.middleClass) return [];
	const requiredSlots = game
		.getCompanyDefinition(companyId)
		.workers.filter(slot => !slot.optional && slot.roles.includes(RoleEnum.middleClass));
	if (!requiredSlots.length) return [];
	const availableWorkers = game.data.roles.middleClass.data.workers.filter(
		worker => !worker.company && !worker.committed && !worker.union,
	);
	const used = new Set<CompanyWorker['id']>();
	const workerIds: CompanyWorker['id'][] = [];
	for (const slot of requiredSlots) {
		const worker = availableWorkers.find(item => !used.has(item.id) && companyWorkerMatchesSlot(item, slot));
		if (!worker) return null;
		used.add(worker.id);
		workerIds.push(worker.id);
	}
	return game.canWorkersFillCompany(workerIds, companyId) ? workerIds : null;
}

function companyWorkerMatchesSlot(worker: CompanyWorker, slot: CompanyCard['workers'][number]) {
	if (!slot.roles.includes(worker.role)) return false;
	return slot.type === WorkerTypeEnum.unskilled || slot.type === worker.type;
}

function resolveCompanyTransferEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'company' }>,
	companyId: string,
) {
	const { roleName: sourceOwner, company } = game.getCompanyById(companyId);
	if (!companyEffectSourceTargets(game, roleName, effect.source).includes(sourceOwner)) {
		return [result(effect, [companyId], 0, false, 'wrong source company owner')];
	}
	const [targetOwner] = companyEffectTargets(game, roleName, effect.target).filter(owner => owner !== sourceOwner);
	if (!targetOwner) return [result(effect, [companyId], 0, false, 'missing transfer target')];
	const targetData = game.data.roles[targetOwner].data;
	if (!('companies' in targetData)) return [result(effect, [companyId], 0, false, 'target cannot own companies')];
	const capacity = targetOwner === RoleEnum.capitalist ? 12 : targetOwner === RoleEnum.middleClass ? 8 : 3;
	if (targetData.companies.length >= capacity)
		return [result(effect, [companyId], 0, false, 'target company board full')];
	const sourceData = game.data.roles[sourceOwner].data;
	if (!('companies' in sourceData)) return [result(effect, [companyId], 0, false, 'source cannot own companies')];
	sourceData.companies = sourceData.companies.filter(item => item.id !== companyId);
	targetData.companies.push(company);
	return [result(effect, [companyId, `${sourceOwner}->${targetOwner}`], 1, true)];
}

function resolveWorkerTypeEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'worker-type' }>,
) {
	if (effect.type !== 'worker' || effect.action !== 'add') {
		return [result(effect, [resolution.workerType], 0, false, 'worker type not applicable')];
	}
	if (!isCompanyWorkerType(resolution.workerType)) {
		return [result(effect, [resolution.workerType], 0, false, 'worker type not found')];
	}
	if (effect.workerType && effect.workerType !== 'any' && effect.workerType !== resolution.workerType) {
		return [result(effect, [resolution.workerType], 0, false, 'wrong worker type')];
	}
	const targetRole = resolution.role ?? (isWorkerOwnerRole(roleName) ? roleName : null);
	if (!targetRole || !game.data.roles[targetRole].active) {
		return [result(effect, [resolution.workerType], 0, false, 'worker role not active')];
	}
	const amount = resolveWorkerAmountLimit(game, roleName, effect);
	if (!Number.isFinite(amount) || amount < 1) return [result(effect, [targetRole], 0, false, 'zero amount')];
	if (!hasSupplyWorkers(game, targetRole, resolution.workerType, amount, effect.source)) {
		return [result(effect, [targetRole], amount, false, 'worker supply unavailable')];
	}

	if (effect.target === 'company') {
		if (!resolution.companyId) return [result(effect, [targetRole], amount, false, 'company not selected')];
		const workerIds: CompanyWorker['id'][] = [];
		try {
			for (let i = 0; i < amount; ++i) {
				workerIds.push(createEffectWorker(game, targetRole, resolution.workerType));
			}
			game.assignWorkers(
				workerIds.map(workerId => ({ target: 'company', workerId, companyId: resolution.companyId! })),
				{ maxWorkers: amount },
			);
		} catch (error) {
			for (const workerId of workerIds) removeEffectWorker(game, workerId, effect.source);
			return [result(effect, [resolution.companyId], amount, false, errorMessage(error))];
		}
		return [result(effect, [resolution.companyId], amount, true)];
	}

	const targets = workerTargetRoles(game, roleName, effect.target);
	if (!targets.includes(targetRole)) return [result(effect, [targetRole], amount, false, 'wrong worker target')];
	for (let i = 0; i < amount; ++i) createEffectWorker(game, targetRole, resolution.workerType);
	return [result(effect, [targetRole], amount, true)];
}

function resolveWorkerAssignmentEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'worker-assignment' }>,
) {
	if (effect.type !== 'worker' || effect.action !== 'assign') {
		return [result(effect, [], 0, false, 'worker assignment not applicable')];
	}
	if (effect.target !== 'company') return [result(effect, [], 0, false, 'worker target not supported')];
	const limit = resolveWorkerAmountLimit(game, roleName, effect);
	if (resolution.assignments.length > limit) return [result(effect, [], limit, false, 'too many workers')];
	const invalid = resolution.assignments.find(assignment => !workerMatchesEffect(game, assignment.workerId, effect));
	if (invalid) return [result(effect, [String(invalid.workerId)], 0, false, 'worker does not match effect')];
	try {
		game.assignWorkers(resolution.assignments, {
			maxWorkers: Number.isFinite(limit) ? limit : resolution.assignments.length,
		});
	} catch (error) {
		return [result(effect, [], resolution.assignments.length, false, errorMessage(error))];
	}
	const targets = [
		...new Set(
			resolution.assignments.map(assignment =>
				assignment.target === 'company' ? assignment.companyId : 'trade-union',
			),
		),
	];
	return [result(effect, targets, resolution.assignments.length, true)];
}

function resolveWorkerSelectionEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'worker-selection' }>,
) {
	if (effect.type !== 'worker' || effect.action !== 'remove') {
		return [result(effect, [], 0, false, 'worker selection not applicable')];
	}
	const limit = resolveWorkerAmountLimit(game, roleName, effect);
	if (resolution.workerIds.length > limit) return [result(effect, [], limit, false, 'too many workers')];
	const invalid = resolution.workerIds.find(workerId => !workerMatchesEffect(game, workerId, effect));
	if (invalid != null) return [result(effect, [String(invalid)], 0, false, 'worker does not match effect')];
	for (const workerId of resolution.workerIds) removeEffectWorker(game, workerId, 'supply');
	game.settleWorkerPlacement();
	return [result(effect, resolution.workerIds.map(String), resolution.workerIds.length, true)];
}

function applyLegitimacyEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'state:legitimacy-increment' | 'state:legitimacy-decrement' }>,
) {
	if (effect.className === 'chosen') return [result(effect, [], 0, false, 'legitimacy choice needs table input')];
	const amount = resolveAmount(game, roleName, effect.value, { target: effect.className });
	const sign = effect.type === 'state:legitimacy-decrement' ? -1 : 1;
	game.data.roles.state.data.legitimacy[effect.className] += amount * sign;
	return [result(effect, [effect.className], amount, true)];
}

function applyCapitalEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'capital' }>) {
	if (effect.action === 'move-revenue-to-capital' && roleName === RoleEnum.capitalist) {
		game.data.roles.capitalist.data.resources.money.transferRevenueToCapital();
		return [result(effect, [RoleEnum.capitalist], 0, true)];
	}
	const amount = resolveAmount(game, roleName, effect.amount, { target: effect.target });
	if (effect.action === 'spend' && roleName === RoleEnum.capitalist) {
		game.data.roles.capitalist.data.resources.money.remove(amount, { canTakeLoans: true, useCapital: true });
		return [result(effect, [RoleEnum.capitalist], amount, true)];
	}
	return [result(effect, [], amount, false, 'capital effect not applicable')];
}

function resolveCardSelectionEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'card' }>,
) {
	if (effect.type !== 'card') return [result(effect, [resolution.cardId], 0, false, 'card choice not applicable')];
	if (effect.action === 'search') return resolveCompanyCardSearchEffect(game, roleName, effect, resolution.cardId);
	if (effect.action === 'play' && effect.deck === 'business-deal-cards') {
		return resolveBusinessDealCardEffect(game, roleName, effect, resolution);
	}
	if (effect.action === 'discard' && effect.deck === 'event-cards') {
		return resolveEventCardDiscardEffect(game, effect, resolution.cardId);
	}
	return [result(effect, [resolution.cardId], 0, false, 'card choice not applicable')];
}

function resolveCompanyCardSearchEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'card' }>,
	cardId: string,
) {
	const owner = companyDeckOwner(roleName, effect.deck);
	if (!owner) return [result(effect, [cardId], 0, false, 'company deck not found')];
	const data = game.data.roles[owner].data;
	const card = data.companyDeck.getOriginalCard(cardId, { safe: true });
	if (!card) return [result(effect, [cardId], 0, false, 'company card not found')];
	try {
		data.companyDeck.drawById(cardId);
	} catch (error) {
		return [result(effect, [cardId], 0, false, errorMessage(error))];
	}
	data.companyMarket.push(cardId);
	return [result(effect, [cardId], 1, true)];
}

function resolveBusinessDealCardEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'card' }>,
	resolution: Extract<CardEffectResolution, { type: 'card' }>,
) {
	const { cardId } = resolution;
	if (roleName !== RoleEnum.capitalist) return [result(effect, [cardId], 0, false, 'only capitalist can make deals')];
	if (!game.data.board.businessDealCards.includes(cardId)) {
		return [result(effect, [cardId], 0, false, 'business deal not available')];
	}
	const card = game.data.board.decks.businessDealDeck.getOriginalCard(cardId);
	const storage = resolution.storage ?? card.goods;
	const freeTradeZone = resolution.freeTradeZone ?? {};
	const requested = {
		food: (storage.food ?? 0) + (freeTradeZone.food ?? 0),
		luxury: (storage.luxury ?? 0) + (freeTradeZone.luxury ?? 0),
	};
	const numbers = [storage.food ?? 0, storage.luxury ?? 0, freeTradeZone.food ?? 0, freeTradeZone.luxury ?? 0];
	if (!numbers.every(amount => Number.isInteger(amount) && amount >= 0)) {
		return [result(effect, [cardId], 0, false, 'business deal goods invalid')];
	}
	if (requested.food > (card.goods.food ?? 0) || requested.luxury > (card.goods.luxury ?? 0)) {
		return [result(effect, [cardId], 0, false, 'business deal goods unavailable')];
	}
	if (requested.food + requested.luxury === 0) {
		return [result(effect, [cardId], 0, false, 'business deal goods required')];
	}
	const capitalist = game.data.roles.capitalist;
	const storageErrors = capitalist
		.validateBusinessDealGoods(card, storage, freeTradeZone)
		.filter(([key, valid]) => key === 'storageCapacity' && !valid);
	if (storageErrors.length) {
		return [result(effect, [cardId], 0, false, 'business deal storage full')];
	}
	capitalist.performBusinessDeal(cardId, storage, freeTradeZone);
	return [result(effect, [cardId], 1, true)];
}

function resolveEventCardDiscardEffect(game: Game, effect: Extract<StateEffect, { type: 'card' }>, cardId: string) {
	const state = game.data.roles.state.data;
	if (!state.eventCards.includes(cardId)) return [result(effect, [cardId], 0, false, 'event card not on board')];
	state.eventCards = state.eventCards.filter(id => id !== cardId);
	state.eventDiscard.push(cardId);
	return [result(effect, [cardId], 1, true)];
}

function applyCardEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'card' }>,
	runtime: EffectRuntime,
) {
	if (effect.action === 'reveal') return revealCardEffect(game, roleName, effect);
	if (effect.action === 'discard') return discardCardEffect(game, roleName, effect, runtime);
	if (effect.action === 'search') return searchCardEffect(game, roleName, effect);
	if (effect.action === 'play') return playCardEffect(game, roleName, effect);
	if (effect.action !== 'draw') return [result(effect, [], 0, false, 'card effect needs table input')];
	const targets = effect.target === 'market' ? [roleName] : resolveTargetRoles(game, roleName, effect.target);
	const amount = resolveAmount(game, roleName, effect.amount ?? 1, { target: effect.target });
	for (const target of targets) {
		const data = game.data.roles[target].data as any;
		if (effect.deck?.includes('company') && data.companyDeck && data.companyMarket) {
			for (let i = 0; i < amount && data.companyDeck.size > 0; ++i) data.companyMarket.push(data.companyDeck.draw().id);
		} else if (data.actionDeck && data.actionHand) {
			for (let i = 0; i < amount && data.actionDeck.size > 0; ++i) data.actionHand.push(data.actionDeck.draw().id);
		}
	}
	return [result(effect, targets, amount, targets.length > 0)];
}

function revealCardEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'card' }>) {
	const amount = resolveAmount(game, roleName, effect.amount ?? 1, { target: effect.target });
	if (effect.deck === 'export-cards') {
		const revealed = drawDeckCards(game.data.board.decks.foreignMarketDeck, amount).map(card => card.id);
		game.data.board.revealedCards.foreignMarket.push(...revealed);
		return [result(effect, revealed, revealed.length, true)];
	}
	if (effect.deck === 'event-cards') {
		const state = game.data.roles.state.data;
		const revealed = drawDeckCards(state.eventDeck, amount).map(card => card.id);
		game.data.board.revealedCards.event.push(...revealed);
		return [result(effect, revealed, revealed.length, true)];
	}
	return [result(effect, [], amount, false, 'card effect needs table input')];
}

function discardCardEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'card' }>,
	runtime: EffectRuntime,
) {
	const amount = resolveAmount(game, roleName, effect.amount ?? 1, { target: effect.target });
	if (effect.deck === 'export-cards') {
		if (runtime.awaitingChoice) return [result(effect, [], 0, true, 'resolved by export choice')];
		const discarded = game.data.board.revealedCards.foreignMarket.splice(0, amount);
		return [result(effect, discarded, discarded.length, true)];
	}
	if (effect.deck === 'event-cards') {
		const state = game.data.roles.state.data;
		if (!state.eventCards.length) return [result(effect, [], 0, true)];
		if (state.eventCards.length <= amount) {
			const discarded = state.eventCards.splice(0, amount);
			state.eventDiscard.push(...discarded);
			return [result(effect, discarded, discarded.length, true)];
		}
		return [result(effect, state.eventCards, amount, false, 'card discard needs table input')];
	}
	return [result(effect, [], amount, false, 'card effect needs table input')];
}

function searchCardEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'card' }>) {
	const owner = companyDeckOwner(roleName, effect.deck);
	if (!owner) return [result(effect, [], 0, false, 'card search needs table input')];
	const cards = game.data.roles[owner].data.companyDeck.ids;
	return [
		result(
			effect,
			cards,
			Math.min(cards.length, resolveAmount(game, roleName, effect.amount ?? 1)),
			false,
			'card search needs table input',
		),
	];
}

function playCardEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'card' }>) {
	const amount = resolveAmount(game, roleName, effect.amount ?? 1, { target: effect.target });
	if (effect.deck === 'business-deal-cards') {
		return [result(effect, game.data.board.businessDealCards, amount, false, 'card play needs table input')];
	}
	return [result(effect, [], amount, false, 'card effect needs table input')];
}

function drawDeckCards<Cards extends ReadonlyArray<{ id: string }>>(
	deck: { size: number; draw: () => Cards[number] },
	amount: number,
) {
	const cards: Cards[number][] = [];
	for (let i = 0; i < amount && deck.size > 0; ++i) cards.push(deck.draw());
	return cards;
}

function companyDeckOwner(roleName: RoleName, deck?: string) {
	if (deck?.includes('middle-class-company')) return RoleEnum.middleClass;
	if (deck?.includes('capitalist-class-company') || deck?.includes('capitalist-company')) return RoleEnum.capitalist;
	if (roleName === RoleEnum.middleClass || roleName === RoleEnum.capitalist) return roleName;
	return null;
}

function resolveEventEffect(
	game: Game,
	roleName: RoleName,
	effect: StateEffect,
	resolution: Extract<CardEffectResolution, { type: 'event' }>,
) {
	if (effect.type !== 'event') return [result(effect, [resolution.cardId], 0, false, 'event choice not applicable')];
	if (effect.action === 'place') return resolveEventPlaceEffect(game, effect, resolution.cardId);
	if (effect.action === 'perform') return resolveEventPerformEffect(game, roleName, effect, resolution.cardId);
	return [result(effect, [resolution.cardId], 0, false, 'event action not supported')];
}

function resolveEventPlaceEffect(game: Game, effect: Extract<StateEffect, { type: 'event' }>, cardId: string) {
	const state = game.data.roles.state.data;
	if (!game.data.board.revealedCards.event.includes(cardId)) {
		return [result(effect, [cardId], 0, false, 'event card not revealed')];
	}
	if (state.eventCards.length >= 2) return [result(effect, [cardId], 0, false, 'event board full')];
	game.data.board.revealedCards.event = game.data.board.revealedCards.event.filter(id => id !== cardId);
	state.eventCards.push(cardId);
	returnRevealedEventsToDeck(game);
	return [result(effect, [cardId], 1, true)];
}

function resolveEventPerformEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'event' }>,
	cardId: string,
) {
	const state = game.data.roles.state.data;
	if (!state.eventCards.includes(cardId)) return [result(effect, [cardId], 0, false, 'event card not on board')];
	const card = state.eventDeck.getOriginalCard(cardId);
	state.eventCards = state.eventCards.filter(id => id !== cardId);
	state.eventDiscard.push(cardId);
	const runtime: EffectRuntime = {
		lastCost: 0,
		awaitingCompanyBuildCost: false,
		awaitingChoice: false,
		awaitingEventPlacement: false,
	};
	const stateEffects = (card.stateEffects ?? []).map(stateEffect => eventStateEffectWithReward(card, stateEffect));
	return [
		result(effect, [cardId], 1, true),
		...stateEffects.flatMap(stateEffect => applyStateEffect(game, roleName, stateEffect, runtime)),
		...eventChoiceEffects(card).flatMap(stateEffect => applyStateEffect(game, roleName, stateEffect, runtime)),
	];
}

function eventStateEffectWithReward(
	card: { choices?: Array<{ label: string; reward?: string }> },
	stateEffect: StateEffect,
): StateEffect {
	if (stateEffect.type === 'money') {
		const targetedMoneyReward = eventTargetedMoneyReward(card, stateEffect);
		return targetedMoneyReward ? { ...stateEffect, reward: targetedMoneyReward } : stateEffect;
	}
	if (stateEffect.type === 'resource-combination') {
		const targetedItemReward = eventTargetedItemReward(card, stateEffect);
		if (targetedItemReward) return { ...stateEffect, reward: targetedItemReward };
		const fixedReward = eventTargetedFixedLegitimacyReward(card, stateEffect);
		return fixedReward ? { ...stateEffect, reward: fixedReward } : stateEffect;
	}
	if (stateEffect.type === 'vote') {
		const targetedVotingCubeReward = eventTargetedVotingCubeReward(card, stateEffect);
		return targetedVotingCubeReward ? { ...stateEffect, reward: targetedVotingCubeReward } : stateEffect;
	}
	if (stateEffect.type !== 'resource' || !isResourceName(stateEffect.resource)) return stateEffect;
	const targetedBoughtResourceReward = eventTargetedBoughtResourceReward(card, stateEffect);
	if (targetedBoughtResourceReward) return { ...stateEffect, reward: targetedBoughtResourceReward };
	const fixedReward = eventTargetedFixedLegitimacyReward(card, stateEffect);
	if (fixedReward) return { ...stateEffect, reward: fixedReward };
	const targetedLegitimacyReward = eventTargetedLegitimacyReward(card, stateEffect);
	if (targetedLegitimacyReward) return { ...stateEffect, reward: targetedLegitimacyReward };
	if (stateEffect.action !== 'spend') return stateEffect;
	const choices = card.choices ?? [];
	if (choices.length !== 1) return stateEffect;
	const match = choices[0].reward?.match(/^Gain (\d+) VP for every ([a-z ]+) spent\.$/i);
	if (!match) return stateEffect;
	const resource = resourceFromLabel(match[2]);
	if (resource !== stateEffect.resource) return stateEffect;
	return {
		...stateEffect,
		reward: {
			type: 'victory-points-per-amount',
			amount: Number(match[1]),
		},
	};
}

function eventTargetedMoneyReward(
	card: { choices?: Array<{ label: string; reward?: string }> },
	stateEffect: Extract<StateEffect, { type: 'money' }>,
) {
	if (stateEffect.action !== 'provide' || stateEffect.target !== 'any') return null;
	const choices = card.choices ?? [];
	const rewards = choices.flatMap(choice => {
		const role = roleFromClassLabel(choice.label);
		const reward = choice.reward ? moneyProvidedRewardFromText(choice.reward) : null;
		const fixedReward = choice.reward ? fixedChosenMoneyRewardFromText(choice.reward, stateEffect) : null;
		if (!role || (!reward && !fixedReward)) return [];
		return [[role, reward ?? fixedReward] as const];
	});
	if (rewards.length !== choices.length) return null;
	return {
		type: 'targeted-per-amount',
		rewards: Object.fromEntries(rewards),
	} satisfies Extract<StateEffect, { type: 'money' }>['reward'];
}

function fixedChosenMoneyRewardFromText(text: string, stateEffect: Extract<StateEffect, { type: 'money' }>) {
	if (!stateEffect.targetCount || typeof stateEffect.amount !== 'number') return null;
	const fixedReward = fixedLegitimacyRewardFromText(text.replace(/ if chosen\.$/i, '.'));
	if (!fixedReward) return null;
	return {
		type: 'legitimacy-per-amount',
		amount: fixedReward.amount,
		divisor: stateEffect.amount,
		className: fixedReward.className,
	} satisfies SingleAmountEffectReward;
}

function moneyProvidedRewardFromText(text: string) {
	const victoryPoints = text.match(/^Gain (\d+) VP for every (\d+) money provided\.$/i);
	if (victoryPoints) {
		return {
			type: 'victory-points-per-amount',
			amount: Number(victoryPoints[1]),
			divisor: Number(victoryPoints[2]),
		} satisfies Extract<StateEffect, { type: 'money' }>['reward'];
	}
	const legitimacy = text.match(/^Gain (\d+) (?:(.+) )?Legitimacy for every (\d+) money provided\.$/i);
	if (!legitimacy) return null;
	return {
		type: 'legitimacy-per-amount',
		amount: Number(legitimacy[1]),
		divisor: Number(legitimacy[3]),
		className: legitimacy[2] ? (roleFromClassLabel(legitimacy[2]) ?? 'target') : 'target',
	} satisfies Extract<StateEffect, { type: 'money' }>['reward'];
}

function eventTargetedLegitimacyReward(
	card: { choices?: Array<{ label: string; reward?: string }> },
	stateEffect: Extract<StateEffect, { type: 'resource' }>,
) {
	if (stateEffect.action !== 'provide' || stateEffect.target !== 'any') return null;
	const choices = card.choices ?? [];
	if (!choices.length) return null;
	const rewards = choices.flatMap(choice => {
		const role = roleFromClassLabel(choice.label);
		if (!role) return [];
		const match = choice.reward?.match(
			/^Gain (\d+) (?:[A-Za-z ]+ )?Legitimacy for every (?:(\d+) )?([a-z ]+) provided(?: to the [A-Za-z ]+)?\.$/i,
		);
		if (!match) return [];
		const resource = resourceFromLabel(match[3]);
		if (resource !== stateEffect.resource) return [];
		return [
			{
				role,
				amount: Number(match[1]),
				divisor: match[2] ? Number(match[2]) : 1,
			},
		];
	});
	if (rewards.length !== choices.length) return null;
	const [first] = rewards;
	if (!rewards.every(reward => reward.amount === first.amount && reward.divisor === first.divisor)) return null;
	return {
		type: 'legitimacy-per-amount',
		amount: first.amount,
		divisor: first.divisor,
		className: 'target',
	} satisfies Extract<StateEffect, { type: 'resource' }>['reward'];
}

function eventTargetedBoughtResourceReward(
	card: { choices?: Array<{ label: string; reward?: string }> },
	stateEffect: Extract<StateEffect, { type: 'resource' }>,
) {
	if (stateEffect.action !== 'buy' || stateEffect.source !== 'other') return null;
	const choices = card.choices ?? [];
	if (!choices.length) return null;
	const rewards = choices.flatMap(choice => {
		const role = roleFromClassLabel(choice.label);
		if (!role) return [];
		const match = choice.reward?.match(/^Gain (\d+) (?:(.+) )?Legitimacy for every (\d+) ([a-z ]+) bought\.$/i);
		if (!match) return [];
		const resource = resourceFromLabel(match[4]);
		if (resource !== stateEffect.resource) return [];
		return [
			[
				role,
				{
					type: 'legitimacy-per-amount',
					amount: Number(match[1]),
					divisor: Number(match[3]),
					className: match[2] ? (roleFromClassLabel(match[2]) ?? 'target') : 'target',
				} satisfies SingleAmountEffectReward,
			] as const,
		];
	});
	if (rewards.length !== choices.length) return null;
	return {
		type: 'targeted-per-amount',
		rewards: Object.fromEntries(rewards),
	} satisfies Extract<StateEffect, { type: 'resource' }>['reward'];
}

function eventTargetedVotingCubeReward(
	card: { choices?: Array<{ label: string; reward?: string }> },
	stateEffect: Extract<StateEffect, { type: 'vote' }>,
) {
	if (stateEffect.action !== 'add-cubes' || !stateEffect.split) return null;
	const choices = card.choices ?? [];
	if (!choices.length) return null;
	const rewards = choices.flatMap(choice => {
		const role = roleFromClassLabel(choice.label);
		if (!role) return [];
		const match = choice.reward?.match(/^Gain (\d+) (?:(.+) )?Legitimacy for every (\d+) voting cubes provided\.$/i);
		if (!match) return [];
		return [
			[
				role,
				{
					type: 'legitimacy-per-amount',
					amount: Number(match[1]),
					divisor: Number(match[3]),
					className: match[2] ? (roleFromClassLabel(match[2]) ?? 'target') : 'target',
				} satisfies SingleAmountEffectReward,
			] as const,
		];
	});
	if (rewards.length !== choices.length) return null;
	return {
		type: 'targeted-per-amount',
		rewards: Object.fromEntries(rewards),
	} satisfies Extract<StateEffect, { type: 'vote' }>['reward'];
}

function eventTargetedItemReward(
	card: { choices?: Array<{ label: string; reward?: string }> },
	stateEffect: Extract<StateEffect, { type: 'resource-combination' }>,
) {
	if (stateEffect.action !== 'provide' || stateEffect.target !== 'any') return null;
	const choices = card.choices ?? [];
	if (!choices.length) return null;
	const rewards = choices.flatMap(choice => {
		const role = roleFromClassLabel(choice.label);
		const reward = choice.reward ? itemProvidedRewardFromText(choice.reward) : null;
		if (!role || !reward) return [];
		return [[role, reward] as const];
	});
	if (rewards.length !== choices.length) return null;
	return {
		type: 'targeted-per-amount',
		rewards: Object.fromEntries(rewards),
	} satisfies Extract<StateEffect, { type: 'resource-combination' }>['reward'];
}

function itemProvidedRewardFromText(text: string): SingleAmountEffectReward | null {
	const victoryPoints = text.match(/^Gain (\d+) VP for every (?:(\d+) )?items? provided\.$/i);
	if (victoryPoints) {
		return {
			type: 'victory-points-per-amount',
			amount: Number(victoryPoints[1]),
			divisor: victoryPoints[2] ? Number(victoryPoints[2]) : 1,
		} satisfies Extract<StateEffect, { type: 'resource-combination' }>['reward'];
	}
	const legitimacy = text.match(/^Gain (\d+) (?:(.+) )?Legitimacy for every (?:(\d+) )?items? provided\.$/i);
	if (!legitimacy) return null;
	return {
		type: 'legitimacy-per-amount',
		amount: Number(legitimacy[1]),
		divisor: legitimacy[3] ? Number(legitimacy[3]) : 1,
		className: legitimacy[2] ? (roleFromClassLabel(legitimacy[2]) ?? 'target') : 'target',
	} satisfies Extract<StateEffect, { type: 'resource-combination' }>['reward'];
}

function eventTargetedFixedLegitimacyReward(
	card: { choices?: Array<{ label: string; reward?: string }> },
	stateEffect: Extract<StateEffect, { type: 'resource' | 'resource-combination' }>,
) {
	if (stateEffect.action !== 'provide' || stateEffect.target !== 'any') return null;
	const choices = card.choices ?? [];
	if (!choices.length) return null;
	const rewards = choices.flatMap(choice => {
		const role = roleFromClassLabel(choice.label);
		const reward = choice.reward ? fixedLegitimacyRewardFromText(choice.reward) : null;
		if (!role || !reward) return [];
		return [[role, reward] as const];
	});
	if (rewards.length !== choices.length) return null;
	return {
		type: 'targeted-per-amount',
		rewards: Object.fromEntries(rewards),
	} satisfies Extract<StateEffect, { type: 'resource' | 'resource-combination' }>['reward'];
}

function fixedLegitimacyRewardFromText(
	text: string,
): Extract<SingleAmountEffectReward, { type: 'legitimacy-fixed' }> | null {
	const legitimacy = text.match(/^Gain (\d+) (?:(.+) )?Legitimacy\.$/i);
	if (!legitimacy) return null;
	return {
		type: 'legitimacy-fixed',
		amount: Number(legitimacy[1]),
		className: legitimacy[2] ? (roleFromClassLabel(legitimacy[2]) ?? 'target') : 'target',
	};
}

function resourceFromLabel(label: string): Resource | null {
	const normalized = label.toLowerCase().trim();
	if (normalized === 'health' || normalized === 'healthcare') return ResourceEnum.healthcare;
	if (normalized === 'media influence') return ResourceEnum.influence;
	return (Object.values(ResourceEnum) as Resource[]).find(resource => resource === normalized) ?? null;
}

function roleFromClassLabel(label: string): PlayerClass | null {
	const normalized = label.toLowerCase().trim();
	if (normalized === 'working class') return RoleEnum.workingClass;
	if (normalized === 'middle class') return RoleEnum.middleClass;
	if (normalized === 'capitalist class') return RoleEnum.capitalist;
	return null;
}

function eventChoiceEffects(card: {
	choices?: Array<{ label: string; reward?: string; stateEffects?: StateEffect[] }>;
	stateEffects?: StateEffect[];
}) {
	if (eventChoicesAreResolvedByTargetedStateEffect(card)) return [];
	const choices = card.choices?.filter(choice => choice.stateEffects?.length) ?? [];
	if (!choices.length) return [];
	return [
		{
			type: 'choice',
			options: choices.map(choice => choice.label),
			branches: choices.map(choice => choice.stateEffects ?? []),
		} satisfies Extract<StateEffect, { type: 'choice' }>,
	];
}

function eventChoicesAreResolvedByTargetedStateEffect(card: {
	choices?: Array<{ label: string; reward?: string }>;
	stateEffects?: StateEffect[];
}) {
	return (card.stateEffects ?? []).some(stateEffect => {
		if (stateEffect.type === 'choice') return true;
		if (stateEffect.type === 'money' && stateEffect.targetCount) return true;
		if (stateEffect.type !== 'resource' && stateEffect.type !== 'resource-combination') return false;
		return !!eventTargetedFixedLegitimacyReward(card, stateEffect);
	});
}

function applyEventEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'event' }>,
	runtime: EffectRuntime,
) {
	const amount = resolveAmount(game, roleName, effect.amount ?? 1, { target: effect.target });
	if (effect.action === 'place') {
		const revealed = game.data.board.revealedCards.event;
		if (!revealed.length) return [result(effect, [], 0, true)];
		if (revealed.length === 1 && game.data.roles.state.data.eventCards.length < 2) {
			return resolveEventPlaceEffect(game, effect, revealed[0]);
		}
		runtime.awaitingEventPlacement = true;
		return [result(effect, revealed, amount, false, 'event choice needs table input')];
	}
	if (effect.action === 'perform') {
		const events = game.data.roles.state.data.eventCards;
		if (!events.length && runtime.awaitingEventPlacement) {
			return [result(effect, game.data.board.revealedCards.event, amount, false, 'event choice needs table input')];
		}
		if (!events.length) return [result(effect, [], 0, false, 'no event on board')];
		return [result(effect, events, amount, false, 'event choice needs table input')];
	}
	return [result(effect, [], amount, false, 'event effect needs table input')];
}

function returnRevealedEventsToDeck(game: Game) {
	const state = game.data.roles.state.data;
	const returning = game.data.board.revealedCards.event.splice(0).reverse();
	for (const id of returning) state.eventDeck.returnToTop(id);
}

function applyStorageEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'storage' }>) {
	if (effect.action !== 'build' || !effect.resource || effect.resource === 'any') {
		return [result(effect, [], 0, false, 'storage choice needs table input')];
	}
	if (!isStorageResource(effect.resource)) {
		return [result(effect, [effect.resource], 0, false, 'storage resource not supported')];
	}
	const resource = effect.resource;
	const targets = resolveTargetRoles(game, roleName, effect.target).filter(target => {
		const data = game.data.roles[target].data as any;
		return !!data.storage;
	});
	if (!targets.length) return [result(effect, [], 0, false, 'storage target not supported')];
	if (targets.some(target => (game.data.roles[target].data as any).storage[resource])) {
		return [result(effect, targets, 0, false, 'storage already owned')];
	}
	for (const target of targets) {
		const data = game.data.roles[target].data as any;
		data.storage[resource] = true;
	}
	return [result(effect, targets, 1, targets.length > 0)];
}

function isStorageResource(resource: Resource | CompanyTradeableResource | 'any'): resource is TradeableResource {
	return (
		resource === ResourceEnum.food ||
		resource === ResourceEnum.healthcare ||
		resource === ResourceEnum.education ||
		resource === ResourceEnum.luxury
	);
}

function applyWorkerEffect(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'worker' }>) {
	if (effect.action !== 'add') {
		return [result(effect, [], 0, false, 'worker effect needs table input')];
	}
	if (!effect.workerType || effect.workerType === 'any') {
		return [result(effect, [], 0, false, 'worker type needs table input')];
	}
	if (effect.target === 'company') return [result(effect, [], 0, false, 'worker company needs table input')];
	const targets = workerTargetRoles(game, roleName, effect.target);
	const amount = resolveAmount(game, roleName, effect.amount ?? 1, { target: effect.target });
	for (const target of targets) {
		if (!hasSupplyWorkers(game, target, effect.workerType, amount, effect.source)) {
			return [result(effect, [target], amount, false, 'worker supply unavailable')];
		}
		for (let i = 0; i < amount; ++i) createEffectWorker(game, target, effect.workerType);
	}
	return [result(effect, targets, amount, targets.length > 0)];
}

function applyCompanyEffect(
	game: Game,
	roleName: RoleName,
	effect: Extract<StateEffect, { type: 'company' }>,
	runtime: EffectRuntime,
) {
	if (
		effect.action === 'produce' ||
		effect.action === 'adjust-wages' ||
		effect.action === 'strike' ||
		effect.action === 'add-automation' ||
		effect.action === 'build' ||
		effect.action === 'sell' ||
		effect.action === 'transfer'
	) {
		if (effect.action === 'build') runtime.awaitingCompanyBuildCost = true;
		return [
			result(effect, companyEffectTargets(game, roleName, effect.target), 0, false, 'company choice needs table input'),
		];
	}
	return [result(effect, [], 0, false, 'company effect needs table input')];
}

function workerTargetRoles(
	game: Game,
	roleName: RoleName,
	target: Extract<StateEffect, { type: 'worker' }>['target'],
): RoleNameWorkingMiddleClass[] {
	if (target === 'unemployed-workers') return isWorkerOwnerRole(roleName) ? [roleName] : [];
	return resolveTargetRoles(game, roleName, target).filter(isWorkerOwnerRole);
}

function resolveWorkerAmountLimit(game: Game, roleName: RoleName, effect: Extract<StateEffect, { type: 'worker' }>) {
	const amount = effect.amount ?? 1;
	if (amount === 'all') return Number.POSITIVE_INFINITY;
	if (typeof amount === 'object' && amount.type === 'up-to') {
		if (amount.amount === 'available') return countMatchingWorkers(game, effect);
		if (typeof amount.amount === 'number') return amount.amount;
	}
	return resolveAmount(game, roleName, amount, { target: effect.target });
}

function countMatchingWorkers(game: Game, effect: Extract<StateEffect, { type: 'worker' }>) {
	return [RoleEnum.workingClass, RoleEnum.middleClass].reduce(
		(total, role) =>
			total + game.data.roles[role].data.workers.filter(worker => workerMatchesEffect(game, worker.id, effect)).length,
		0,
	);
}

function workerMatchesEffect(
	game: Game,
	workerId: CompanyWorker['id'],
	effect: Extract<StateEffect, { type: 'worker' }>,
) {
	const { worker } = game.getWorkerById(workerId);
	if (effect.workerType && effect.workerType !== 'any' && worker.type !== effect.workerType) return false;
	if (effect.source === 'unemployed-workers') return !worker.company && !worker.union;
	if (effect.source === 'company') return !!worker.company;
	if (effect.source === 'supply') return false;
	return true;
}

function hasSupplyWorkers(
	game: Game,
	role: RoleNameWorkingMiddleClass,
	workerType: CompanyWorkerType,
	amount: number,
	source: Extract<StateEffect, { type: 'worker' }>['source'],
) {
	return (
		!takesWorkerFromSupply(source) ||
		countAvailableNewWorkers(game.data.roles[role].data.availableWorkers, workerType) >= amount
	);
}

function createEffectWorker(game: Game, role: RoleNameWorkingMiddleClass, workerType: CompanyWorkerType) {
	return game.data.roles[role].newWorker(workerType);
}

function removeEffectWorker(
	game: Game,
	workerId: CompanyWorker['id'],
	destination: Extract<StateEffect, { type: 'worker' }>['source'],
) {
	const { roleName, worker } = game.getWorkerById(workerId);
	if (worker.company) {
		const { company } = game.getCompanyById(worker.company);
		company.workers = company.workers.filter(id => id !== workerId);
	}
	if (takesWorkerFromSupply(destination)) game.data.roles[roleName].data.availableWorkers[worker.type] += 1;
	game.data.roles[roleName].data.workers = game.data.roles[roleName].data.workers.filter(
		worker => worker.id !== workerId,
	);
}

function takesWorkerFromSupply(source: Extract<StateEffect, { type: 'worker' }>['source']) {
	return !source || source === 'supply';
}

function isWorkerOwnerRole(role: RoleName): role is RoleNameWorkingMiddleClass {
	return role === RoleEnum.workingClass || role === RoleEnum.middleClass;
}

function isCompanyWorkerType(value: string): value is CompanyWorkerType {
	return Object.values(WorkerTypeEnum).includes(value as CompanyWorkerType);
}

function isResourceName(value: unknown): value is Resource {
	return Object.values(ResourceEnum).includes(value as Resource);
}

function errorMessage(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

function resolveAmount(
	game: Game,
	roleName: RoleName,
	amount: StateEffectAmount,
	context: { resource?: Resource; target?: TargetRole | string; source?: TargetRole | string; cost?: number } = {},
): number {
	if (typeof amount === 'number') return amount;
	if (amount === 'all') return availableAmount(game, roleName, context);
	if (amount === 'any') return 0;
	if (amount.type === 'up-to') {
		const available =
			amount.amount === 'available'
				? availableAmount(game, roleName, context)
				: amountValue(game, roleName, amount.amount, context);
		return typeof amount.amount === 'number'
			? Math.min(amount.amount, availableAmount(game, roleName, context) || amount.amount)
			: available;
	}
	if (amount.type === 'per')
		return amount.amount * countPer(game, roleName, amount.per, amount.target ?? context.target);
	if (amount.type === 'fraction') {
		const base = amountValue(game, roleName, amount.of, context);
		const value = (base * amount.numerator) / amount.denominator;
		if (amount.round === 'up') return Math.ceil(value);
		if (amount.round === 'down') return Math.floor(value);
		return Math.round(value);
	}
	return 0;
}

function resolveChosenAmountTarget(amount: StateEffectAmount, role: PlayerClass): StateEffectAmount {
	if (!amount || typeof amount !== 'object') return amount;
	if (amount.type === 'per' && amount.target === 'chosen') return { ...amount, target: role };
	return amount;
}

function amountUsesCost(amount: StateEffectAmount) {
	return typeof amount === 'object' && amount.type === 'fraction' && amount.of === 'cost';
}

function amountValue(
	game: Game,
	roleName: RoleName,
	value:
		| number
		| 'population'
		| 'public-company'
		| 'operational-company'
		| 'population-or-operational-company'
		| 'available'
		| 'state-resource-available'
		| 'cost'
		| 'revenue',
	context: { cost?: number; resource?: Resource; target?: TargetRole | string } = {},
) {
	if (typeof value === 'number') return value;
	if (value === 'public-company') return game.data.roles.state.data.companies.length;
	if (value === 'population') {
		const targetPopulation = resolveTargetRoles(game, roleName, context.target).reduce(
			(total, role) => total + population(game, role),
			0,
		);
		return targetPopulation || population(game, roleName);
	}
	if (value === 'operational-company') return countPer(game, roleName, value, context.target);
	if (value === 'state-resource-available') {
		return context.resource && isStateStorageResource(context.resource)
			? game.getStateResourceAvailable(context.resource)
			: 0;
	}
	if (value === 'population-or-operational-company') {
		return (
			resolveTargetRoles(game, roleName, context.target).reduce((total, role) => {
				const rolePopulation = population(game, role);
				if (rolePopulation) return total + rolePopulation;
				return role === RoleEnum.workingClass ? total : total + game.countOperationalCompanies(role);
			}, 0) || population(game, roleName)
		);
	}
	if (value === 'available') return availableAmount(game, roleName, {});
	if (value === 'revenue') return game.data.roles.capitalist.data.resources.money.revenue;
	if (value === 'cost') return context.cost ?? 0;
	return 0;
}

function countPer(game: Game, roleName: RoleName, per: string, target: TargetRole | string | undefined) {
	const roles = resolveTargetRoles(game, roleName, target);
	if (per === 'proposed-bill') {
		return Object.values(game.data.board.policyProposals).filter(proposal => {
			if (!proposal) return false;
			return roles.length ? roles.includes(proposal.role) : true;
		}).length;
	}
	if (per === 'trade-union') return Object.values(game.data.roles.workingClass.data.unions).filter(Boolean).length;
	if (per === 'matching-policy') return 0;
	return roles.reduce((total, role) => {
		const data = game.data.roles[role].data as any;
		if (per === 'population') return total + population(game, role);
		if (per === 'loan') return total + (data.resources.money.loans ?? 0);
		if (per === 'company') return total + (data.companies?.length ?? 0);
		if (per === 'operational-company' && role !== RoleEnum.workingClass) {
			return total + game.countOperationalCompanies(role as Exclude<RoleName, 'workingClass'>);
		}
		if (per === 'operational-healthcare-company' && role !== RoleEnum.workingClass) {
			return (
				total +
				game.data.roles[role].data.companies.filter(company => {
					const def = game.getCompanyDefinition(company.id);
					return def.industry === ResourceEnum.healthcare && game.isCompanyOperationalFor(company);
				}).length
			);
		}
		if (per === 'employed-worker') return total + (data.workers?.filter((worker: any) => worker.company).length ?? 0);
		if (per === 'public-or-capitalist-sector-worker') {
			return (
				total +
				(data.workers?.filter((worker: any) => {
					if (!worker.company) return false;
					const owner = game.getCompanyById(worker.company).roleName;
					return owner === RoleEnum.state || owner === RoleEnum.capitalist;
				}).length ?? 0)
			);
		}
		if (per === 'public-sector-worker') return total + countPublicSectorWorkers(game, role);
		if (per === 'unemployed-worker') {
			return total + (data.workers?.filter((worker: any) => !worker.company && !worker.union).length ?? 0);
		}
		if (per === 'available') return total + availableAmount(game, role, {});
		return total;
	}, 0);
}

function countPublicSectorWorkers(game: Game, role: RoleName) {
	if (role !== RoleEnum.workingClass && role !== RoleEnum.middleClass) return 0;
	return game.data.roles[role].data.workers.filter(worker => {
		if (!worker.company) return false;
		return game.getCompanyById(worker.company).roleName === RoleEnum.state;
	}).length;
}

function availableAmount(game: Game, roleName: RoleName, context: { resource?: Resource }) {
	if (context.resource) return game.data.roles[roleName].data.resources[context.resource]?.value ?? 0;
	return 0;
}

function resolveTargetRoles(game: Game, roleName: RoleName, target: TargetRole | string | undefined): RoleName[] {
	if (!target || target === 'self') return [roleName];
	if (target === 'all') return game.activeRoleNames;
	if (target === 'other') return game.activeRoleNames.filter(role => role !== roleName);
	if (isRoleName(target)) return game.data.roles[target].active || target === RoleEnum.state ? [target] : [];
	return [];
}

function resolveSourceRoles(game: Game, roleName: RoleName, source: TargetRole | string | undefined): RoleName[] {
	if (!source || source === 'self') return [roleName];
	if (source === 'all') return game.activeRoleNames;
	if (source === 'other') return game.activeRoleNames.filter(role => role !== roleName);
	if (isRoleName(source)) return game.data.roles[source].active || source === RoleEnum.state ? [source] : [];
	return [];
}

function resolveRequirementRoles(game: Game, roleName: RoleName, target: TargetRole | 'all-players'): RoleName[] {
	if (target === 'all-players') return game.activeRoleNames;
	return resolveTargetRoles(game, roleName, target);
}

function stateBenefitTargets(roleName: RoleName, targets: RoleName[]): RoleNameNoState[] {
	if (roleName !== RoleEnum.state) return [];
	return targets.filter((target): target is RoleNameNoState => target !== RoleEnum.state);
}

function addStateBenefit(
	game: Game,
	target: RoleNameNoState,
	benefit: { type: 'resource'; resource: Resource; amount: number } | { type: 'voting-cube'; amount: number },
) {
	const state = game.data.roles.state.data;
	if (state.benefitTurns[target] !== game.data.turn) {
		for (const existing of state.benefits[target]) {
			if (existing.type === 'voting-cube') game.data.roles[target].data.availableVotingCubes += existing.amount;
		}
		state.benefits[target] = [];
		state.benefitTurns[target] = game.data.turn;
	}
	state.benefits[target].push(benefit);
}

function companyOwnerRoles(game: Game) {
	return game.activeRoleNames.filter(role => role !== RoleEnum.workingClass);
}

function companyEffectTargets(game: Game, roleName: RoleName, target: TargetRole | string | undefined) {
	if (target === 'company') return companyOwnerRoles(game);
	return resolveTargetRoles(game, roleName, target).filter(isCompanyOwnerRole);
}

function companyEffectSourceTargets(game: Game, roleName: RoleName, source: TargetRole | string | undefined) {
	if (source === 'company') return companyOwnerRoles(game);
	return resolveSourceRoles(game, roleName, source).filter(isCompanyOwnerRole);
}

function isCompanyEffectTarget(
	game: Game,
	roleName: RoleName,
	target: TargetRole | string | undefined,
	owner: RoleName,
) {
	if (!isCompanyOwnerRole(owner)) return false;
	return companyEffectTargets(game, roleName, target).includes(owner);
}

function isCompanyOwnerRole(role: RoleName): role is Exclude<RoleName, typeof RoleEnum.workingClass> {
	return role !== RoleEnum.workingClass;
}

function companyMatchesIndustry(
	game: Game,
	companyId: string,
	industry: Extract<StateEffect, { type: 'company' }>['industry'],
) {
	if (!industry || industry === 'any') return true;
	const def = game.getCompanyDefinition(companyId);
	if (industry === 'agriculture-or-luxury') return def.industry === 'food' || def.industry === 'luxury';
	return def.industry === industry;
}

function companyWageFromAmount(amount: number) {
	if (amount === 1 || amount === 2 || amount === 3) return `l${amount}` as const;
	return null;
}

function population(game: Game, roleName: RoleName) {
	const role = game.data.roles[roleName] as any;
	return typeof role.getPopulation === 'function' ? role.getPopulation() : 0;
}

function resourceTradeCost(game: Game, source: RoleName | undefined, resource: Resource, amount: number) {
	if (!source) return 0;
	const role = game.data.roles[source] as any;
	return typeof role.getPrice === 'function' ? role.getPrice(resource) * amount : 0;
}

function policyValue(policy: PolicyName | undefined, value: PolicyValue | string) {
	if (typeof value === 'number') return policy ? { policy, value } : null;
	const parsed = parsePolicyString(value);
	return parsed ?? null;
}

function parsePolicyString(value: string): { policy: PolicyName; value: PolicyValue } | null {
	const match = value.match(/^([1-7])([ABC])$/);
	if (!match) return null;
	const policy = (
		[
			PolicyEnum.fiscalPolicy,
			PolicyEnum.laborMarket,
			PolicyEnum.taxation,
			PolicyEnum.healthcare,
			PolicyEnum.education,
			PolicyEnum.foreignTrade,
			PolicyEnum.immigration,
		] as const
	)[Number(match[1]) - 1];
	const section = { A: 0, B: 1, C: 2 }[match[2] as 'A' | 'B' | 'C'] as PolicyValue;
	return { policy, value: section };
}

function compare(left: number, operator: string, right: number) {
	if (operator === '==') return left === right;
	if (operator === '!=') return left !== right;
	if (operator === '<') return left < right;
	if (operator === '<=') return left <= right;
	if (operator === '>') return left > right;
	if (operator === '>=') return left >= right;
	return false;
}

function isRoleName(value: string): value is RoleName {
	return (
		value === RoleEnum.workingClass ||
		value === RoleEnum.middleClass ||
		value === RoleEnum.capitalist ||
		value === RoleEnum.state
	);
}

function isPlayerClassRole(role: string): role is PlayerClass {
	return role === RoleEnum.workingClass || role === RoleEnum.middleClass || role === RoleEnum.capitalist;
}

function isActivePlayerClass(game: Game, role: RoleName): role is PlayerClass {
	return role !== RoleEnum.state && game.data.roles[role].active;
}

function isExternalTarget(value: string | undefined) {
	return value === 'supply' || value === 'bank' || value === 'foreign-market' || value === 'market';
}

function result(
	effect: StateEffect,
	targets: string[],
	amount: number,
	applied: boolean,
	note?: string,
): AppliedCardEffect {
	return {
		type: effect.type,
		action: 'action' in effect ? effect.action : undefined,
		targets,
		amount,
		applied,
		effect,
		note,
	};
}
