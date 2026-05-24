import { expect, test } from 'vitest';

import Game from '../Game';
import { applyCardEffects, isCardRequirementMet, resolvePendingCardEffect } from '../cardEffects';
import { PolicyEnum, ResourceEnum, RoleEnum } from '../types';

import type { ActionCard } from '../cards/actionCards';

function setupGame() {
	const game = new Game({
		players: [
			{ name: 'Working Class', role: RoleEnum.workingClass },
			{ name: 'Middle Class', role: RoleEnum.middleClass },
			{ name: 'Capitalist Class', role: RoleEnum.capitalist },
			{ name: 'State', role: RoleEnum.state },
		],
	});
	game.setupBoard();
	game.setupRound();
	return game;
}

function testCard(stateEffects: ActionCard['stateEffects']): ActionCard {
	return {
		id: 'test-card',
		name: 'Test Card',
		rawText: '',
		frontImage: 'fixtures/assets/decks-sorted/test.png',
		backImage: null,
		source: { deck: 'test', file: 'test.png' },
		stateEffectsCoverage: 'complete',
		stateEffects,
	} as unknown as ActionCard;
}

test('transfers explicit money and resources to target roles', () => {
	const game = setupGame();
	game.data.roles.state.data.benefits.workingClass = [{ type: 'resource', resource: ResourceEnum.food, amount: 99 }];
	game.data.roles.state.data.benefitTurns.workingClass = game.data.turn - 1;
	const stateMoney = game.data.roles.state.data.resources.money.value;
	const stateHealthcare = game.data.roles.state.data.resources.healthcare.value;
	const workingMoney = game.data.roles.workingClass.data.resources.money.value;
	const workingHealthcare = game.data.roles.workingClass.data.resources.healthcare.value;

	const effects = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([
			{ type: 'money', action: 'provide', amount: 15, target: RoleEnum.workingClass },
			{ type: 'resource', action: 'provide', resource: 'healthcare', amount: 1, target: RoleEnum.workingClass },
		]),
	);

	expect(effects.every(effect => effect.applied)).toBe(true);
	expect(game.data.roles.state.data.resources.money.value).toBe(stateMoney - 15);
	expect(game.data.roles.state.data.resources.healthcare.value).toBe(stateHealthcare - 1);
	expect(game.data.roles.workingClass.data.resources.money.value).toBe(workingMoney);
	expect(game.data.roles.workingClass.data.resources.healthcare.value).toBe(workingHealthcare);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.money, amount: 15 },
		{ type: 'resource', resource: ResourceEnum.healthcare, amount: 1 },
	]);
});

test('resolves per-worker amounts and policy-gated effects', () => {
	const game = setupGame();
	game.data.board.policies.taxation = 0;
	const unemployed = game.data.roles.workingClass.data.workers.filter(
		worker => !worker.company && !worker.union,
	).length;

	const effects = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'victory-points',
				action: 'gain',
				amount: { type: 'per', amount: 2, per: 'unemployed-worker', target: 'self' },
				target: 'self',
			},
			{
				type: 'money',
				action: 'gain',
				amount: 99,
				target: 'self',
				condition: { type: 'policy', mode: 'all', policies: ['3C'] },
			},
		]),
	);

	expect(game.data.roles.workingClass.data.score).toBe(unemployed * 2);
	expect(effects[1]).toMatchObject({ applied: false, note: 'condition not met' });
});

test('blocks policy proposals for the rest of the round', () => {
	const game = setupGame();
	const influence = game.data.roles.workingClass.data.resources.influence.value;
	const [pending, gained] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{ type: 'policy', action: 'block-proposals' },
			{ type: 'resource', action: 'gain', resource: 'influence', amount: 1, target: 'self' },
		]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'policy choice needs table input' });
	expect(gained).toMatchObject({ applied: true, amount: 1 });

	const [blocked] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'policy',
		policy: PolicyEnum.healthcare,
		value: game.data.board.policies.healthcare,
	});
	expect(blocked).toMatchObject({ applied: true, targets: [PolicyEnum.healthcare] });
	expect(game.data.board.policyProposalLocks.healthcare).toBe(RoleEnum.workingClass);
	expect(game.data.roles.workingClass.data.resources.influence.value).toBe(influence + 1);

	const [proposal] = resolvePendingCardEffect(
		game,
		RoleEnum.middleClass,
		testCard([{ type: 'policy', action: 'propose' }]).stateEffects[0],
		{
			type: 'policy',
			policy: PolicyEnum.healthcare,
			value: 2,
		},
	);
	expect(proposal).toMatchObject({ applied: false, note: 'policy proposal blocked' });

	game.cleanupRound();
	expect(game.data.board.policyProposalLocks).toEqual({});
});

test('discards another bill and lets the discarded owner propose again', () => {
	const game = setupGame();
	game.data.board.policyProposals.taxation = { role: RoleEnum.middleClass, value: 1 };

	const card = testCard([
		{
			type: 'policy',
			action: 'discard-proposal',
			condition: { type: 'proposed-bills', operator: '<=', count: 3 },
		},
		{
			type: 'choice',
			options: ['Propose a Bill', 'Skip your proposal'],
			branches: [[{ type: 'policy', action: 'propose' }], []],
		},
		{
			type: 'choice',
			options: ['Discarded player proposes a Bill', 'Skip discarded player proposal'],
			branches: [[{ type: 'policy', action: 'propose', proposer: 'last-discarded-proposal-owner' }], []],
		},
	]);
	const [discardPending, selfChoice, discardedChoice] = applyCardEffects(game, RoleEnum.capitalist, card);

	const [discarded] = resolvePendingCardEffect(game, RoleEnum.capitalist, discardPending.effect, {
		type: 'policy',
		policy: PolicyEnum.taxation,
		value: 1,
	});
	expect(discarded).toMatchObject({ applied: true, targets: [PolicyEnum.taxation] });
	expect(game.data.board.policyProposals.taxation).toBeUndefined();
	expect(game.data.board.lastDiscardedPolicyProposal?.role).toBe(RoleEnum.middleClass);

	const selfProposal = resolvePendingCardEffect(game, RoleEnum.capitalist, selfChoice.effect, {
		type: 'choice',
		optionIndex: 0,
	}).find(effect => effect.type === 'policy');
	expect(selfProposal).toMatchObject({ applied: false, note: 'policy choice needs table input' });
	resolvePendingCardEffect(game, RoleEnum.capitalist, selfProposal!.effect, {
		type: 'policy',
		policy: PolicyEnum.taxation,
		value: 1,
	});
	expect(game.data.board.policyProposals.taxation).toEqual({ role: RoleEnum.capitalist, value: 1 });

	const ownerProposal = resolvePendingCardEffect(game, RoleEnum.capitalist, discardedChoice.effect, {
		type: 'choice',
		optionIndex: 0,
	}).find(effect => effect.type === 'policy');
	expect(ownerProposal).toMatchObject({ applied: false, note: 'policy choice needs table input' });
	resolvePendingCardEffect(game, RoleEnum.capitalist, ownerProposal!.effect, {
		type: 'policy',
		policy: PolicyEnum.healthcare,
		value: 2,
	});
	expect(game.data.board.policyProposals.healthcare).toEqual({ role: RoleEnum.middleClass, value: 2 });
});

test('counts only the active player bills for Momentum for Change', () => {
	const game = setupGame();
	game.data.board.policyProposals.taxation = { role: RoleEnum.workingClass, value: 1 };
	game.data.board.policyProposals.education = { role: RoleEnum.middleClass, value: 1 };
	const influence = game.data.roles.workingClass.data.resources.influence.value;

	applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'resource',
				action: 'gain',
				resource: 'influence',
				amount: { type: 'per', amount: 1, per: 'proposed-bill', target: 'self' },
				target: 'self',
			},
		]),
	);

	expect(game.data.roles.workingClass.data.resources.influence.value).toBe(influence + 1);
});

test('places State influence gains into personal influence', () => {
	const game = setupGame();
	const media = game.data.roles.state.data.resources.influence.value;
	const personal = game.data.roles.state.data.resources.personalInfluence.value;

	applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'resource', action: 'gain', resource: 'influence', amount: 2, target: 'self' }]),
	);

	expect(game.data.roles.state.data.resources.influence.value).toBe(media);
	expect(game.data.roles.state.data.resources.personalInfluence.value).toBe(personal + 2);
});

test('counts expansion COVID company and worker payouts', () => {
	const game = setupGame();
	const middleMoney = game.data.roles.middleClass.data.resources.money.value;
	const capitalistMoney = game.data.roles.capitalist.data.resources.money.value;
	const middlePublicOrCapitalistWorkers = game.data.roles.middleClass.data.workers.filter(worker => {
		if (!worker.company) return false;
		const owner = game.getCompanyById(worker.company).roleName;
		return owner === RoleEnum.state || owner === RoleEnum.capitalist;
	}).length;
	const middleCompanies = game.data.roles.middleClass.data.companies.length;
	const clinic = game.data.roles.capitalist.data.companies.find(company => {
		const def = game.getCompanyDefinition(company.id);
		return def.industry === ResourceEnum.healthcare;
	})!;
	const healthcareWorker = game.data.roles.workingClass.data.workers.find(
		item => item.type === ResourceEnum.healthcare,
	)!;
	const unskilledWorker = game.data.roles.workingClass.data.workers.find(
		item => item.type === 'unskilled' && !item.company,
	)!;
	healthcareWorker.company = clinic.id;
	unskilledWorker.company = clinic.id;
	clinic.workers = [healthcareWorker.id, unskilledWorker.id];

	applyCardEffects(
		game,
		RoleEnum.middleClass,
		testCard([
			{
				type: 'money',
				action: 'gain',
				amount: { type: 'per', amount: 2, per: 'public-or-capitalist-sector-worker', target: 'self' },
				source: 'state',
				target: 'self',
			},
			{
				type: 'money',
				action: 'gain',
				amount: { type: 'per', amount: 4, per: 'company', target: 'self' },
				source: 'state',
				target: 'self',
			},
		]),
	);
	applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([
			{
				type: 'money',
				action: 'gain',
				amount: { type: 'per', amount: 15, per: 'operational-healthcare-company', target: 'self' },
				source: 'state',
				target: 'self',
			},
		]),
	);

	expect(game.data.roles.middleClass.data.resources.money.value).toBe(
		middleMoney + middlePublicOrCapitalistWorkers * 2 + middleCompanies * 4,
	);
	expect(game.data.roles.capitalist.data.resources.money.value).toBe(capitalistMoney + 15);
});

test('resolves the State COVID vaccination program', () => {
	const game = setupGame();
	const availableCapacity = game.getStateResourceAvailable(ResourceEnum.healthcare);
	const population = game.data.roles.workingClass.getPopulation();
	const stateHealthcare = game.data.roles.state.data.resources.healthcare.value;
	const stateMoney = game.data.roles.state.data.resources.money.value;
	const legitimacy = game.data.roles.state.data.legitimacy.workingClass;

	const [bought, pendingProvide] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([
			{
				type: 'resource',
				action: 'buy',
				resource: ResourceEnum.healthcare,
				amount: { type: 'up-to', amount: 'state-resource-available' },
				source: 'foreign-market',
				target: 'self',
				price: 5,
			},
			{
				type: 'resource',
				action: 'provide',
				resource: ResourceEnum.healthcare,
				amount: { type: 'per', amount: 1, per: 'population', target: 'chosen' },
				source: 'self',
				target: 'any',
				reward: { type: 'legitimacy-per-amount', amount: 1, divisor: 3, className: 'target' },
			},
		]),
	);

	expect(bought).toMatchObject({
		type: 'resource',
		action: 'buy',
		applied: true,
		amount: availableCapacity,
		note: `paid ${availableCapacity * 5} money`,
	});
	expect(game.data.roles.state.data.resources.healthcare.value).toBe(stateHealthcare + availableCapacity);
	expect(game.data.roles.state.data.resources.money.value).toBe(stateMoney - availableCapacity * 5);
	expect(pendingProvide).toMatchObject({ applied: false, note: 'target needs table input' });

	const provided = resolvePendingCardEffect(game, RoleEnum.state, pendingProvide.effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});

	expect(provided[0]).toMatchObject({
		type: 'resource',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: population,
	});
	expect(provided[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: Math.floor(population / 3),
	});
	expect(game.data.roles.state.data.resources.healthcare.value).toBe(stateHealthcare + availableCapacity - population);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.healthcare, amount: population },
	]);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(legitimacy + Math.floor(population / 3));
});

test('treats supply and foreign market targets as costs paid by the player', () => {
	const game = setupGame();
	const money = game.data.roles.workingClass.data.resources.money.value;
	game.data.roles.workingClass.data.resources.food.add(3);

	applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{ type: 'money', action: 'spend', amount: 5, target: 'supply' },
			{
				type: 'resource',
				action: 'sell',
				resource: 'food',
				amount: { type: 'up-to', amount: 2 },
				target: 'foreign-market',
			},
		]),
	);

	expect(game.data.roles.workingClass.data.resources.money.value).toBe(money - 5);
	expect(game.data.roles.workingClass.data.resources.food.value).toBe(1);
});

test('uses the previous resource purchase cost for fraction money effects', () => {
	const game = setupGame();
	const money = game.data.roles.workingClass.data.resources.money.value;
	const stateMoney = game.data.roles.state.data.resources.money.value;
	const healthcarePrice = game.data.roles.state.getPrice('healthcare');

	applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'resource',
				action: 'buy',
				resource: 'healthcare',
				amount: { type: 'up-to', amount: 'population' },
				source: 'state',
				target: 'self',
			},
			{
				type: 'money',
				action: 'pay',
				amount: { type: 'fraction', numerator: 1, denominator: 2, of: 'cost', round: 'up' },
				source: 'self',
				target: 'state',
			},
		]),
	);

	const expectedCost = Math.ceil((healthcarePrice * game.data.roles.workingClass.getPopulation()) / 2);
	expect(game.data.roles.workingClass.data.resources.healthcare.value).toBe(
		game.data.roles.workingClass.getPopulation(),
	);
	expect(game.data.roles.workingClass.data.resources.money.value).toBe(money - expectedCost);
	expect(game.data.roles.state.data.resources.money.value).toBe(stateMoney + expectedCost);
});

test('changes and proposes policy values', () => {
	const game = setupGame();

	applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([
			{ type: 'policy', action: 'change', policy: PolicyEnum.taxation, value: 2 },
			{ type: 'policy', action: 'propose', value: '4A' },
		]),
	);

	expect(game.data.board.policies.taxation).toBe(2);
	expect(game.data.board.policyProposals.healthcare).toEqual({
		role: RoleEnum.capitalist,
		value: 0,
	});
});

test('policy card changes apply policy side effects', () => {
	const game = setupGame();
	const beforeMoney = game.data.roles.state.data.resources.money.value;

	applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'policy', action: 'change', policy: PolicyEnum.fiscalPolicy, value: 1 }]),
	);

	expect(game.data.board.policies.fiscalPolicy).toBe(1);
	expect(game.data.roles.state.data.companies).toHaveLength(6);
	expect(game.data.roles.state.data.resources.money.value).toBe(beforeMoney - 60);
});

test('resolves pending policy choices', () => {
	const game = setupGame();
	game.data.board.policies.immigration = 0;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([{ type: 'policy', action: 'propose', policy: PolicyEnum.immigration }]),
	);

	expect(pending).toMatchObject({
		applied: false,
		note: 'policy choice needs table input',
		effect: { type: 'policy', action: 'propose', policy: PolicyEnum.immigration },
	});

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'policy',
		policy: PolicyEnum.immigration,
		value: 1,
	});

	expect(resolved.applied).toBe(true);
	expect(game.data.board.policyProposals.immigration).toEqual({
		role: RoleEnum.workingClass,
		value: 1,
	});
});

test('resolves card policy proposals with immediate votes', () => {
	const game = setupGame();
	game.data.board.policies.immigration = 0;
	game.data.roles.workingClass.data.resources.influence.add(1);
	const influence = game.data.roles.workingClass.data.resources.influence.value;
	const score = game.data.roles.workingClass.data.score;
	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([{ type: 'policy', action: 'propose', policy: PolicyEnum.immigration }]),
	);

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'policy',
		policy: PolicyEnum.immigration,
		value: 1,
		immediateVote: true,
		preferences: {
			workingClass: true,
			middleClass: true,
			capitalist: true,
			state: true,
		},
	});

	expect(resolved).toMatchObject({
		applied: true,
		targets: [PolicyEnum.immigration],
		amount: 1,
		note: expect.stringContaining('immediate vote passed'),
	});
	expect(game.data.board.policyProposals.immigration).toBeUndefined();
	expect(game.data.board.policies.immigration).toBe(1);
	expect(game.data.roles.workingClass.data.resources.influence.value).toBe(influence - 1);
	expect(game.data.roles.workingClass.data.score).toBe(score + 3);
});

test('rejects card policy immediate votes when the card disallows them', () => {
	const game = setupGame();
	game.data.board.policies.immigration = 0;
	game.data.roles.workingClass.data.resources.influence.add(1);
	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([{ type: 'policy', action: 'propose', policy: PolicyEnum.immigration, immediateVoteAllowed: false }]),
	);

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'policy',
		policy: PolicyEnum.immigration,
		value: 1,
		immediateVote: true,
	});

	expect(resolved).toMatchObject({ applied: false, note: 'immediate vote not allowed' });
	expect(game.data.board.policyProposals.immigration).toBeUndefined();
});

test('resolves selected choice branches', () => {
	const game = setupGame();
	const money = game.data.roles.workingClass.data.resources.money.value;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'choice',
				options: ['Take money', 'Gain points'],
				stateEffects: [
					{ type: 'money', action: 'gain', amount: 5, target: 'self' },
					{ type: 'victory-points', action: 'gain', amount: 3, target: 'self' },
				],
			},
		]),
	);
	const resolved = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'choice',
		optionIndex: 1,
	});

	expect(resolved[0]).toMatchObject({ applied: true, note: 'Gain points' });
	expect(game.data.roles.workingClass.data.score).toBe(3);
	expect(game.data.roles.workingClass.data.resources.money.value).toBe(money);
});

test('resolves single-option choice bundles', () => {
	const game = setupGame();
	const money = game.data.roles.workingClass.data.resources.money.value;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'choice',
				options: ['Take both rewards'],
				stateEffects: [
					{ type: 'money', action: 'gain', amount: 5, target: 'self' },
					{ type: 'victory-points', action: 'gain', amount: 3, target: 'self' },
				],
			},
		]),
	);
	resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, { type: 'choice', optionIndex: 0 });

	expect(game.data.roles.workingClass.data.score).toBe(3);
	expect(game.data.roles.workingClass.data.resources.money.value).toBe(money + 5);
});

test('resolves multi-effect choice branches', () => {
	const game = setupGame();
	const money = game.data.roles.workingClass.data.resources.money.value;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'choice',
				options: ['Take money', 'Gain points'],
				branches: [
					[{ type: 'money', action: 'gain', amount: 5, target: 'self' }],
					[
						{ type: 'victory-points', action: 'gain', amount: 3, target: 'self' },
						{ type: 'money', action: 'gain', amount: 2, target: 'self' },
					],
				],
			},
		]),
	);
	resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, { type: 'choice', optionIndex: 1 });

	expect(game.data.roles.workingClass.data.score).toBe(3);
	expect(game.data.roles.workingClass.data.resources.money.value).toBe(money + 2);
});

test('leaves ambiguous single-option choices unresolved', () => {
	const game = setupGame();
	const food = game.data.roles.middleClass.data.resources.food.value;
	const luxury = game.data.roles.middleClass.data.resources.luxury.value;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.middleClass,
		testCard([
			{
				type: 'choice',
				options: ['Buy food or luxury'],
				stateEffects: [
					{ type: 'resource', action: 'buy', resource: 'food', amount: 1, source: 'foreign-market', target: 'self' },
					{ type: 'resource', action: 'buy', resource: 'luxury', amount: 1, source: 'foreign-market', target: 'self' },
				],
			},
		]),
	);
	const [resolved] = resolvePendingCardEffect(game, RoleEnum.middleClass, pending.effect, {
		type: 'choice',
		optionIndex: 0,
	});

	expect(resolved).toMatchObject({ applied: false, note: 'choice needs more detail' });
	expect(game.data.roles.middleClass.data.resources.food.value).toBe(food);
	expect(game.data.roles.middleClass.data.resources.luxury.value).toBe(luxury);
});

test('resolves chosen legitimacy effects', () => {
	const game = setupGame();
	const legitimacy = game.data.roles.state.data.legitimacy.workingClass;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'state:legitimacy-increment', className: 'chosen', value: 1 }]),
	);

	expect(pending).toMatchObject({
		applied: false,
		note: 'legitimacy choice needs table input',
	});

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [RoleEnum.workingClass], amount: 1 });
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(legitimacy + 1);
});

test('resolves target class resource effects with chosen per amounts', () => {
	const game = setupGame();
	const population = game.data.roles.workingClass.getPopulation();
	const stateHealthcare = game.data.roles.state.data.resources.healthcare.value;
	const workingHealthcare = game.data.roles.workingClass.data.resources.healthcare.value;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([
			{
				type: 'resource',
				action: 'provide',
				resource: 'healthcare',
				amount: { type: 'per', amount: 1, per: 'population', target: 'chosen' },
				source: 'self',
				target: 'any',
			},
		]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'target needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [RoleEnum.workingClass], amount: population });
	expect(game.data.roles.workingClass.data.resources.healthcare.value).toBe(workingHealthcare);
	expect(game.data.roles.state.data.resources.healthcare.value).toBe(stateHealthcare - population);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.healthcare, amount: population },
	]);
});

test('resolves any-resource buy choices with chosen source and amount', () => {
	const game = setupGame();
	game.data.roles.middleClass.data.resources.luxury.add(5);
	const middleLuxury = game.data.roles.middleClass.data.resources.luxury.value;
	const workingLuxury = game.data.roles.workingClass.data.resources.luxury.value;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'resource',
				action: 'buy',
				resource: 'any',
				amount: { type: 'up-to', amount: 'available' },
				source: 'any',
				target: 'self',
			},
		]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'resource choice needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'resource',
		resource: ResourceEnum.luxury,
		amount: 2,
		source: RoleEnum.middleClass,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [RoleEnum.workingClass], amount: 2 });
	expect(game.data.roles.workingClass.data.resources.luxury.value).toBe(workingLuxury + 2);
	expect(game.data.roles.middleClass.data.resources.luxury.value).toBe(middleLuxury - 2);
});

test('resolves any-resource sell choices with chosen amount', () => {
	const game = setupGame();
	game.data.roles.capitalist.data.resources.food.add(4);
	const food = game.data.roles.capitalist.data.resources.food.value;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([
			{
				type: 'resource',
				action: 'sell',
				resource: 'any',
				amount: { type: 'up-to', amount: 'available' },
				source: 'self',
				target: 'foreign-market',
			},
		]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'resource choice needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.capitalist, pending.effect, {
		type: 'resource',
		resource: ResourceEnum.food,
		amount: 3,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [RoleEnum.capitalist], amount: 3 });
	expect(game.data.roles.capitalist.data.resources.food.value).toBe(food - 3);
});

test('resolves target class vote effects', () => {
	const game = setupGame();
	const bag = game.data.board.votingCubeBag.workingClass;
	const available = game.data.roles.workingClass.data.availableVotingCubes;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'vote', action: 'add-cubes', amount: 2, target: 'any' }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'target needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [RoleEnum.workingClass], amount: 2 });
	expect(game.data.board.votingCubeBag.workingClass).toBe(bag);
	expect(game.data.roles.workingClass.data.availableVotingCubes).toBe(available - 2);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([{ type: 'voting-cube', amount: 2 }]);
	expect(game.data.roles.state.data.benefitTurns.workingClass).toBe(game.data.turn);

	game.data.roles.state.receiveBenefits(RoleEnum.workingClass);
	expect(game.data.board.votingCubeBag.workingClass).toBe(bag + 2);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([]);
	expect(game.data.roles.state.data.benefitTurns.workingClass).toBe(null);
});

test('stacks state resource and voting cube benefits resolved during the same turn', () => {
	const game = setupGame();
	const available = game.data.roles.workingClass.data.availableVotingCubes;

	const effects = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([
			{ type: 'resource', action: 'provide', resource: 'influence', amount: 1, target: 'any' },
			{ type: 'vote', action: 'add-cubes', amount: 2, target: 'any' },
		]),
	);

	const resourceEffect = effects.find(effect => effect.effect.type === 'resource');
	const voteEffect = effects.find(effect => effect.effect.type === 'vote');
	if (!resourceEffect || !voteEffect) throw new Error('Expected resource and vote effects');

	resolvePendingCardEffect(game, RoleEnum.state, resourceEffect.effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});
	resolvePendingCardEffect(game, RoleEnum.state, voteEffect.effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});

	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.influence, amount: 1 },
		{ type: 'voting-cube', amount: 2 },
	]);
	expect(game.data.roles.workingClass.data.availableVotingCubes).toBe(available - 2);
});

test('returns replaced State Benefit voting cubes to the class supply', () => {
	const game = setupGame();
	const available = game.data.roles.workingClass.data.availableVotingCubes;
	game.data.roles.workingClass.data.availableVotingCubes -= 2;
	game.data.roles.state.data.benefits.workingClass = [{ type: 'voting-cube', amount: 2 }];
	game.data.roles.state.data.benefitTurns.workingClass = game.data.turn - 1;

	applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'money', action: 'provide', amount: 5, target: RoleEnum.workingClass }]),
	);

	expect(game.data.roles.workingClass.data.availableVotingCubes).toBe(available);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.money, amount: 5 },
	]);
});

test('reveals and returns voting cubes for card effects', () => {
	const game = setupGame();
	game.data.board.votingCubeBag = {
		workingClass: 3,
		middleClass: 0,
		capitalist: 0,
	};

	const effects = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{ type: 'vote', action: 'reveal-cubes', amount: 2, target: 'bag' },
			{ type: 'vote', action: 'return-cubes', amount: 'all', target: 'bag' },
		]),
	);

	expect(effects).toMatchObject([
		{ applied: true, targets: [RoleEnum.workingClass, RoleEnum.workingClass], amount: 2 },
		{ applied: true, targets: [RoleEnum.workingClass, RoleEnum.workingClass], amount: 2 },
	]);
	expect(game.data.board.votingCubeBag.workingClass).toBe(3);
	expect(game.data.board.revealedVotingCubes).toEqual([]);
});

test('resolves immediate votes from pending proposals', () => {
	const game = setupGame();
	game.data.board.policies.fiscalPolicy = 0;
	game.data.board.policyProposals.fiscalPolicy = { role: RoleEnum.workingClass, value: 1 };
	game.data.board.votingCubeBag = {
		workingClass: 5,
		middleClass: 0,
		capitalist: 0,
	};
	const score = game.data.roles.workingClass.data.score;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([{ type: 'vote', action: 'immediate-vote', amount: 1 }]),
	);

	expect(pending).toMatchObject({
		applied: false,
		note: 'immediate vote needs table input',
		targets: [PolicyEnum.fiscalPolicy],
	});
	const [resolved] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'immediate-vote',
		policy: PolicyEnum.fiscalPolicy,
	});

	expect(resolved).toMatchObject({
		applied: true,
		targets: [PolicyEnum.fiscalPolicy],
		amount: 5,
		note: 'passed 5-0',
	});
	expect(game.data.board.policies.fiscalPolicy).toBe(1);
	expect(game.data.board.policyProposals.fiscalPolicy).toBeUndefined();
	expect(game.data.roles.workingClass.data.score).toBe(score + 3);
	expect(game.data.board.votingCubeBag.workingClass).toBe(0);
});

test('uses revealed cubes for immediate votes when available', () => {
	const game = setupGame();
	game.data.board.policies.taxation = 1;
	game.data.board.policyProposals.taxation = { role: RoleEnum.capitalist, value: 2 };
	game.data.board.votingCubeBag = {
		workingClass: 0,
		middleClass: 0,
		capitalist: 0,
	};
	game.data.board.revealedVotingCubes = [
		RoleEnum.capitalist,
		RoleEnum.capitalist,
		RoleEnum.workingClass,
		RoleEnum.workingClass,
		RoleEnum.workingClass,
	];

	const [pending] = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([{ type: 'vote', action: 'immediate-vote', amount: 1 }]),
	);
	const [resolved] = resolvePendingCardEffect(game, RoleEnum.capitalist, pending.effect, {
		type: 'immediate-vote',
		policy: PolicyEnum.taxation,
	});

	expect(resolved).toMatchObject({
		applied: true,
		targets: [PolicyEnum.taxation],
		amount: 5,
		note: 'failed 2-3',
	});
	expect(game.data.board.policies.taxation).toBe(1);
	expect(game.data.board.policyProposals.taxation).toBeUndefined();
	expect(game.data.board.revealedVotingCubes).toEqual([]);
	expect(game.data.board.votingCubeBag.capitalist).toBe(2);
	expect(game.data.board.votingCubeBag.workingClass).toBe(0);
});

test('removes and replaces revealed voting cubes', () => {
	const game = setupGame();
	game.data.board.revealedVotingCubes = [RoleEnum.middleClass, RoleEnum.capitalist];
	const workingAvailable = game.data.roles.workingClass.data.availableVotingCubes;
	const middleAvailable = game.data.roles.middleClass.data.availableVotingCubes;
	const capitalistAvailable = game.data.roles.capitalist.data.availableVotingCubes;

	const [resolved] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([{ type: 'vote', action: 'replace-cubes', amount: 2, target: 'bag' }]),
	);

	expect(resolved).toMatchObject({
		applied: true,
		targets: [RoleEnum.middleClass, RoleEnum.capitalist, RoleEnum.workingClass, RoleEnum.workingClass],
		amount: 2,
	});
	expect(game.data.board.revealedVotingCubes).toEqual([RoleEnum.workingClass, RoleEnum.workingClass]);
	expect(game.data.roles.workingClass.data.availableVotingCubes).toBe(workingAvailable - 2);
	expect(game.data.roles.middleClass.data.availableVotingCubes).toBe(middleAvailable + 1);
	expect(game.data.roles.capitalist.data.availableVotingCubes).toBe(capitalistAvailable + 1);

	const [removed] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([{ type: 'vote', action: 'remove-cubes', amount: { type: 'up-to', amount: 1 }, target: 'bag' }]),
	);

	expect(removed).toMatchObject({ applied: true, targets: [RoleEnum.workingClass], amount: 1 });
	expect(game.data.board.revealedVotingCubes).toEqual([RoleEnum.workingClass]);
	expect(game.data.roles.workingClass.data.availableVotingCubes).toBe(workingAvailable - 1);
});

test('resolves storage resource choices', () => {
	const game = setupGame();

	const [pending] = applyCardEffects(
		game,
		RoleEnum.middleClass,
		testCard([{ type: 'storage', action: 'build', resource: 'any', target: 'self' }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'storage choice needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.middleClass, pending.effect, {
		type: 'storage-resource',
		resource: 'food',
	});

	expect(resolved).toMatchObject({ applied: true, targets: [RoleEnum.middleClass], amount: 1 });
	expect(game.data.roles.middleClass.data.storage.food).toBe(true);
});

test('rejects duplicate and unsupported storage effects', () => {
	const game = setupGame();
	game.data.roles.middleClass.data.storage.food = true;

	const [duplicate] = applyCardEffects(
		game,
		RoleEnum.middleClass,
		testCard([{ type: 'storage', action: 'build', resource: 'food', target: 'self' }]),
	);
	expect(duplicate).toMatchObject({
		applied: false,
		targets: [RoleEnum.middleClass],
		note: 'storage already owned',
	});

	const [unsupportedResource] = applyCardEffects(
		game,
		RoleEnum.middleClass,
		testCard([{ type: 'storage', action: 'build', resource: 'influence', target: 'self' }]),
	);
	expect(unsupportedResource).toMatchObject({
		applied: false,
		targets: [ResourceEnum.influence],
		note: 'storage resource not supported',
	});

	const [unsupportedTarget] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([{ type: 'storage', action: 'build', resource: 'food', target: 'self' }]),
	);
	expect(unsupportedTarget).toMatchObject({
		applied: false,
		note: 'storage target not supported',
	});
});

test('resolves company production choices', () => {
	const game = setupGame();
	const company = game.data.roles.state.data.companies.find(item => item.id === 's-technical-university-1');
	if (!company) throw new Error('Expected setup state company');
	const def = game.getCompanyDefinition(company.id);
	const before = game.data.roles.state.data.resources[def.industry].value;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.middleClass,
		testCard([{ type: 'company', action: 'produce', target: RoleEnum.state }]),
	);

	expect(pending).toMatchObject({
		applied: false,
		note: 'company choice needs table input',
		targets: [RoleEnum.state],
	});

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.middleClass, pending.effect, {
		type: 'company',
		companyId: company.id,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [company.id], amount: 1 });
	expect(game.data.roles.state.data.resources[def.industry].value).toBe(before + def.production);
});

test('resolves company wage choices', () => {
	const game = setupGame();
	const company = game.data.roles.capitalist.company('c-supermarket-2');
	company.wages = 'l1';
	for (const workerId of company.workers) game.getWorkerById(workerId).worker.committed = false;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([{ type: 'company', action: 'adjust-wages', target: 'company', amount: 3 }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'company choice needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.capitalist, pending.effect, {
		type: 'company',
		companyId: company.id,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [company.id], amount: 3 });
	expect(company.wages).toBe('l3');
	for (const workerId of company.workers) expect(game.getWorkerById(workerId).worker.committed).toBe(true);
});

test('resolves company strike choices', () => {
	const game = setupGame();
	const company = game.data.roles.capitalist.company('c-supermarket-2');

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([{ type: 'company', action: 'strike', target: 'company', amount: 1 }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'company choice needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'company',
		companyId: company.id,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [company.id], amount: 1 });
	expect(company.strike).toBe(true);
});

test('resolves company automation choices', () => {
	const game = setupGame();
	const company = game.data.roles.capitalist.company('c-supermarket-2');
	const tokens = game.data.roles.capitalist.data.automationTokens;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([{ type: 'company', action: 'add-automation', target: 'company', amount: 1 }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'company choice needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.capitalist, pending.effect, {
		type: 'company',
		companyId: company.id,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [company.id], amount: 1 });
	expect(company.automationToken).toBe(true);
	expect(game.data.roles.capitalist.data.automationTokens).toBe(tokens - 1);
});

test('resolves company build choices from market', () => {
	const game = setupGame();
	const companyId = game.data.roles.middleClass.data.companyMarket[0];
	const companyCount = game.data.roles.middleClass.data.companies.length;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.middleClass,
		testCard([{ type: 'company', action: 'build', target: 'self' }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'company choice needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.middleClass, pending.effect, {
		type: 'company',
		companyId,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [companyId], amount: 1 });
	expect(game.data.roles.middleClass.data.companyMarket).not.toContain(companyId);
	expect(game.data.roles.middleClass.data.companies).toHaveLength(companyCount + 1);
	expect(game.data.roles.middleClass.data.companies.at(-1)?.id).toBe(companyId);
});

test('defers company build cost payments until the company is chosen', () => {
	const game = setupGame();
	const companyId = game.data.roles.middleClass.data.companyMarket[0];
	const cost = game.getCompanyDefinition(companyId).cost;
	const stateMoney = game.data.roles.state.data.resources.money.value;

	const effects = applyCardEffects(
		game,
		RoleEnum.middleClass,
		testCard([
			{ type: 'company', action: 'build', target: 'self' },
			{
				type: 'money',
				action: 'pay',
				amount: { type: 'fraction', numerator: 1, denominator: 1, of: 'cost' },
				source: 'state',
				target: 'supply',
			},
		]),
	);

	expect(effects[0]).toMatchObject({ applied: false, note: 'company choice needs table input' });
	expect(effects[1]).toMatchObject({ applied: false, note: 'company cost needs table input' });
	expect(game.data.roles.state.data.resources.money.value).toBe(stateMoney);

	const [built] = resolvePendingCardEffect(game, RoleEnum.middleClass, effects[0].effect, {
		type: 'company',
		companyId,
	});
	const [paid] = resolvePendingCardEffect(game, RoleEnum.middleClass, effects[1].effect, {
		type: 'cost',
		cost,
	});

	expect(built).toMatchObject({ applied: true, targets: [companyId] });
	expect(paid).toMatchObject({ applied: true, targets: [RoleEnum.state], amount: cost });
	expect(game.data.roles.state.data.resources.money.value).toBe(stateMoney - cost);
});

test('rejects company build choices below the minimum cost', () => {
	const game = setupGame();
	const companyId = 'm-doctors-office-1';
	game.data.roles.middleClass.data.companyMarket = [companyId];

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'company', action: 'build', target: RoleEnum.middleClass, minimumCost: 15 }]),
	);
	const [resolved] = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'company',
		companyId,
	});

	expect(resolved).toMatchObject({ applied: false, targets: [companyId], note: 'company cost below minimum' });
	expect(game.data.roles.middleClass.data.companyMarket).toContain(companyId);
	expect(game.data.roles.middleClass.company(companyId, { safe: true })).toBeUndefined();
});

test('resolves company sell choices', () => {
	const game = setupGame();
	const company = game.data.roles.capitalist.data.companies[0];
	const money = game.data.roles.capitalist.data.resources.money.value;
	const cost = game.getCompanyDefinition(company.id).cost;
	company.workers = [];

	const [pending] = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([{ type: 'company', action: 'sell', target: 'self' }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'company choice needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.capitalist, pending.effect, {
		type: 'company',
		companyId: company.id,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [company.id], amount: 1 });
	expect(game.data.roles.capitalist.data.companies.some(item => item.id === company.id)).toBe(false);
	expect(game.data.roles.capitalist.data.resources.money.value).toBe(money + cost);
});

test('resolves company transfer choices', () => {
	const game = setupGame();
	const company = game.data.roles.capitalist.data.companies[0];
	game.data.roles.state.data.companies.pop();
	const stateCount = game.data.roles.state.data.companies.length;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'company', action: 'transfer', source: RoleEnum.capitalist, target: RoleEnum.state }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'company choice needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'company',
		companyId: company.id,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [company.id, 'capitalist->state'], amount: 1 });
	expect(game.data.roles.capitalist.data.companies.some(item => item.id === company.id)).toBe(false);
	expect(game.data.roles.state.data.companies).toHaveLength(stateCount + 1);
	expect(game.data.roles.state.data.companies.at(-1)?.id).toBe(company.id);
});

test('resolves worker type choices from supply', () => {
	const game = setupGame();
	const workers = game.data.roles.workingClass.data.workers.length;
	const available = game.data.roles.workingClass.data.availableWorkers.education;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'worker',
				action: 'add',
				amount: 1,
				workerType: 'any',
				source: 'supply',
				target: 'unemployed-workers',
			},
		]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'worker type needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'worker-type',
		workerType: 'education',
	});

	expect(resolved).toMatchObject({ applied: true, targets: [RoleEnum.workingClass], amount: 1 });
	expect(game.data.roles.workingClass.data.workers).toHaveLength(workers + 1);
	expect(game.data.roles.workingClass.data.workers.at(-1)?.type).toBe('education');
	expect(game.data.roles.workingClass.data.availableWorkers.education).toBe(available - 1);
});

test('resolves worker type choices into company slots', () => {
	const game = setupGame();
	const companyId = 'm-regional-radio-station-1';
	game.data.roles.middleClass.data.companies.push({ id: companyId, workers: [], wages: game.getWageId() });

	const [pending] = applyCardEffects(
		game,
		RoleEnum.middleClass,
		testCard([
			{
				type: 'worker',
				action: 'add',
				amount: 1,
				workerType: 'any',
				source: 'supply',
				target: 'company',
			},
		]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'worker type needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.middleClass, pending.effect, {
		type: 'worker-type',
		workerType: 'influence',
		companyId,
	});

	const company = game.data.roles.middleClass.company(companyId);
	expect(resolved).toMatchObject({ applied: true, targets: [companyId], amount: 1 });
	expect(company.workers).toHaveLength(1);
	expect(game.getWorkerById(company.workers[0]).worker).toMatchObject({
		role: RoleEnum.middleClass,
		type: 'influence',
		company: companyId,
		committed: true,
	});
});

test('resolves selected worker assignments from card effects', () => {
	const game = setupGame();
	const company = game.data.roles.capitalist.company('c-supermarket-2');
	for (const workerId of company.workers) game.getWorkerById(workerId).worker.company = null;
	company.workers = [];
	const food = game.data.roles.workingClass.newWorker('food');
	const unskilled = game.data.roles.workingClass.newWorker('unskilled');

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'worker',
				action: 'assign',
				amount: { type: 'up-to', amount: 4 },
				workerType: 'any',
				source: 'unemployed-workers',
				target: 'company',
			},
		]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'worker effect needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'worker-assignment',
		assignments: [
			{ target: 'company', workerId: food, companyId: company.id },
			{ target: 'company', workerId: unskilled, companyId: company.id },
		],
	});

	expect(resolved).toMatchObject({ applied: true, amount: 2 });
	expect(company.workers).toEqual([food, unskilled]);
	expect(game.getWorkerById(food).worker.committed).toBe(true);
	expect(game.getWorkerById(unskilled).worker.committed).toBe(true);
});

test('resolves selected worker removal effects', () => {
	const game = setupGame();
	const worker = game.data.roles.workingClass.data.workers.find(item => !item.company && !item.union);
	if (!worker) throw new Error('Expected unemployed worker');
	const workers = game.data.roles.workingClass.data.workers.length;
	const available = game.data.roles.workingClass.data.availableWorkers[worker.type];

	const [pending] = applyCardEffects(
		game,
		RoleEnum.workingClass,
		testCard([
			{
				type: 'worker',
				action: 'remove',
				amount: { type: 'up-to', amount: 2 },
				workerType: 'any',
				source: 'unemployed-workers',
			},
		]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'worker effect needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.workingClass, pending.effect, {
		type: 'worker-selection',
		workerIds: [worker.id],
	});

	expect(resolved).toMatchObject({ applied: true, amount: 1 });
	expect(game.data.roles.workingClass.data.workers).toHaveLength(workers - 1);
	expect(game.data.roles.workingClass.worker(worker.id, { safe: true })).toBeUndefined();
	expect(game.data.roles.workingClass.data.availableWorkers[worker.type]).toBe(available + 1);
});

test('adds voting cubes, legitimacy, storage, and drawn cards', () => {
	const game = setupGame();
	const capitalistHand = game.data.roles.capitalist.data.actionHand.length;
	const capitalistCubes = game.data.board.votingCubeBag.capitalist;
	const availableCubes = game.data.roles.capitalist.data.availableVotingCubes;

	applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([
			{ type: 'vote', action: 'add-cubes', amount: 3, target: 'bag' },
			{ type: 'state:legitimacy-increment', className: RoleEnum.capitalist, value: 1 },
			{ type: 'storage', action: 'build', resource: 'food', target: 'self' },
			{ type: 'card', action: 'draw', amount: 1, target: 'self' },
		]),
	);

	expect(game.data.board.votingCubeBag.capitalist).toBe(capitalistCubes + 3);
	expect(game.data.roles.capitalist.data.availableVotingCubes).toBe(availableCubes - 3);
	expect(game.data.roles.state.data.legitimacy.capitalist).toBe(3);
	expect(game.data.roles.capitalist.data.storage.food).toBe(true);
	expect(game.data.roles.capitalist.data.actionHand.length).toBe(capitalistHand + 1);
});

test('draws company cards into market targets', () => {
	const game = setupGame();
	const market = game.data.roles.capitalist.data.companyMarket.length;
	const deck = game.data.roles.capitalist.data.companyDeck.size;

	const [effect] = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([{ type: 'card', action: 'draw', amount: 2, deck: 'capitalist-company-market', target: 'market' }]),
	);

	expect(effect).toMatchObject({ applied: true, targets: [RoleEnum.capitalist], amount: 2 });
	expect(game.data.roles.capitalist.data.companyMarket.length).toBe(market + 2);
	expect(game.data.roles.capitalist.data.companyDeck.size).toBe(deck - 2);
});

test('reveals export cards and resolves the replacement choice', () => {
	const game = setupGame();
	const current = game.data.board.foreignMarketCard;

	const effects = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([
			{ type: 'card', action: 'reveal', amount: 2, deck: 'export-cards' },
			{
				type: 'choice',
				options: ['Replace the current Export card with one revealed card', 'Keep the current Export card'],
			},
			{ type: 'card', action: 'discard', amount: 2, deck: 'export-cards' },
		]),
	);

	expect(effects[0]).toMatchObject({ applied: true, amount: 2 });
	expect(effects[1]).toMatchObject({ applied: false, note: 'choice needs table input' });
	expect(effects[2]).toMatchObject({ applied: true, note: 'resolved by export choice' });
	const [selected] = game.data.board.revealedCards.foreignMarket;

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.capitalist, effects[1].effect, {
		type: 'choice',
		optionIndex: 0,
		cardId: selected,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [selected] });
	expect(game.data.board.foreignMarketCard).toBe(selected);
	expect(game.data.board.foreignMarketCard).not.toBe(current);
	expect(game.data.board.revealedCards.foreignMarket).toEqual([]);
});

test('searches company decks into the market before a build selection', () => {
	const game = setupGame();
	const cardId = game.data.roles.capitalist.data.companyDeck.ids[0];
	const market = game.data.roles.capitalist.data.companyMarket.length;
	const deck = game.data.roles.capitalist.data.companyDeck.size;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([{ type: 'card', action: 'search', amount: 1, deck: 'capitalist-class-company-cards' }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'card search needs table input' });
	const [resolved] = resolvePendingCardEffect(game, RoleEnum.capitalist, pending.effect, {
		type: 'card',
		cardId,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [cardId] });
	expect(game.data.roles.capitalist.data.companyMarket).toHaveLength(market + 1);
	expect(game.data.roles.capitalist.data.companyMarket).toContain(cardId);
	expect(game.data.roles.capitalist.data.companyDeck.size).toBe(deck - 1);
});

test('resolves business deal card play effects', () => {
	const game = setupGame();
	game.data.roles.capitalist.data.storage.food = true;
	game.data.roles.capitalist.data.storage.luxury = true;
	const cardId = game.data.board.businessDealCards[0];
	const card = game.data.board.decks.businessDealDeck.getOriginalCard(cardId);
	const money = game.data.roles.capitalist.data.resources.money.value;
	const food = game.data.roles.capitalist.data.resources.food.value;
	const luxury = game.data.roles.capitalist.data.resources.luxury.value;
	const ftzFood = game.data.roles.capitalist.data.freeTradeZoneResources.food.value;
	const ftzLuxury = game.data.roles.capitalist.data.freeTradeZoneResources.luxury.value;
	const tariff = card.tariffs[game.data.board.policies.foreignTrade === 0 ? 0 : 1];

	const [pending] = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([{ type: 'card', action: 'play', amount: 1, deck: 'business-deal-cards' }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'card play needs table input' });
	const [resolved] = resolvePendingCardEffect(game, RoleEnum.capitalist, pending.effect, {
		type: 'card',
		cardId,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [cardId] });
	expect(game.data.board.businessDealCards).not.toContain(cardId);
	expect(game.data.roles.capitalist.data.resources.food.value).toBe(food + (card.goods.food ?? 0));
	expect(game.data.roles.capitalist.data.resources.luxury.value).toBe(luxury + (card.goods.luxury ?? 0));
	expect(game.data.roles.capitalist.data.freeTradeZoneResources.food.value).toBe(ftzFood);
	expect(game.data.roles.capitalist.data.freeTradeZoneResources.luxury.value).toBe(ftzLuxury);
	expect(game.data.roles.capitalist.data.resources.money.value).toBe(money - card.cost - tariff);
});

test('resolves business deal card play effects with free trade zone split', () => {
	const game = setupGame();
	const cardId = game.data.board.businessDealCards[0];
	const card = game.data.board.decks.businessDealDeck.getOriginalCard(cardId);
	const money = game.data.roles.capitalist.data.resources.money.value;
	const food = game.data.roles.capitalist.data.resources.food.value;
	const luxury = game.data.roles.capitalist.data.resources.luxury.value;
	const ftzFood = game.data.roles.capitalist.data.freeTradeZoneResources.food.value;
	const ftzLuxury = game.data.roles.capitalist.data.freeTradeZoneResources.luxury.value;
	const tariff = card.tariffs[game.data.board.policies.foreignTrade === 0 ? 0 : 1];

	const [pending] = applyCardEffects(
		game,
		RoleEnum.capitalist,
		testCard([{ type: 'card', action: 'play', amount: 1, deck: 'business-deal-cards' }]),
	);

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.capitalist, pending.effect, {
		type: 'card',
		cardId,
		storage: { food: 0, luxury: 1 },
		freeTradeZone: { food: card.goods.food ?? 0, luxury: (card.goods.luxury ?? 0) - 1 },
	});

	expect(resolved).toMatchObject({ applied: true, targets: [cardId] });
	expect(game.data.board.businessDealCards).not.toContain(cardId);
	expect(game.data.roles.capitalist.data.resources.food.value).toBe(food);
	expect(game.data.roles.capitalist.data.resources.luxury.value).toBe(luxury + 1);
	expect(game.data.roles.capitalist.data.freeTradeZoneResources.food.value).toBe(ftzFood + (card.goods.food ?? 0));
	expect(game.data.roles.capitalist.data.freeTradeZoneResources.luxury.value).toBe(
		ftzLuxury + (card.goods.luxury ?? 0) - 1,
	);
	expect(game.data.roles.capitalist.data.resources.money.value).toBe(money - card.cost - tariff);
});

test('reveals event cards and resolves event discards by card', () => {
	const game = setupGame();
	const [eventId] = game.data.roles.state.data.eventCards;

	const effects = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([
			{ type: 'card', action: 'reveal', amount: 2, deck: 'event-cards' },
			{ type: 'card', action: 'discard', amount: 1, deck: 'event-cards' },
		]),
	);

	expect(effects[0]).toMatchObject({ applied: true, amount: 2 });
	expect(game.data.board.revealedCards.event).toHaveLength(2);
	expect(effects[1]).toMatchObject({ applied: false, note: 'card discard needs table input' });

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'card',
		cardId: eventId,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [eventId] });
	expect(game.data.roles.state.data.eventCards).not.toContain(eventId);
	expect(game.data.roles.state.data.eventDiscard).toContain(eventId);
});

test('places revealed event cards onto the board', () => {
	const game = setupGame();
	game.data.roles.state.discardEvents();

	const effects = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([
			{ type: 'card', action: 'reveal', amount: 2, deck: 'event-cards' },
			{ type: 'event', action: 'place', amount: 1, target: 'board' },
			{ type: 'event', action: 'perform', amount: 1, target: 'event' },
		]),
	);

	expect(effects[0]).toMatchObject({ applied: true, amount: 2 });
	expect(effects[1]).toMatchObject({ applied: false, note: 'event choice needs table input' });
	expect(effects[2]).toMatchObject({ applied: false, note: 'event choice needs table input' });
	const [selected, returned] = game.data.board.revealedCards.event;

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'event',
		cardId: selected,
	});

	expect(resolved).toMatchObject({ applied: true, targets: [selected] });
	expect(game.data.roles.state.data.eventCards).toContain(selected);
	expect(game.data.board.revealedCards.event).toEqual([]);
	expect(game.data.roles.state.data.eventDeck.ids).toContain(returned);

	const [performed] = resolvePendingCardEffect(game, RoleEnum.state, effects[2].effect, {
		type: 'event',
		cardId: selected,
	});
	expect(performed).toMatchObject({ applied: true, targets: [selected] });
	expect(game.data.roles.state.data.eventDiscard).toContain(selected);
});

test('performs selected event cards and returns nested effects', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-1';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const healthcare = game.data.roles.state.data.resources.healthcare.value;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);

	expect(pending).toMatchObject({ applied: false, note: 'event choice needs table input' });
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});

	expect(effects[0]).toMatchObject({ applied: true, targets: [eventId] });
	expect(effects[1]).toMatchObject({ type: 'resource', action: 'spend', applied: false });
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'resource',
		resource: ResourceEnum.healthcare,
		amount: 4,
	});
	expect(resolved[0]).toMatchObject({ type: 'resource', action: 'spend', applied: true, amount: 4 });
	expect(resolved[1]).toMatchObject({ type: 'victory-points', action: 'gain', applied: true, amount: 4 });
	expect(game.data.roles.state.data.eventCards).toEqual([]);
	expect(game.data.roles.state.data.eventDiscard).toContain(eventId);
	expect(game.data.roles.state.data.resources.healthcare.value).toBe(healthcare - 4);
});

test('resolves event choice branches that spend money for fixed VP', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-2';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const money = game.data.roles.state.data.resources.money.value;
	const score = game.data.roles.state.data.score;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'choice',
		optionIndex: 2,
	});

	expect(effects[1]).toMatchObject({ type: 'choice', applied: false, note: 'choice needs table input' });
	expect(resolved[0]).toMatchObject({ type: 'choice', applied: true, amount: 2 });
	expect(resolved[1]).toMatchObject({ type: 'money', action: 'spend', applied: true, amount: 45 });
	expect(resolved[2]).toMatchObject({ type: 'victory-points', action: 'gain', applied: true, amount: 6 });
	expect(game.data.roles.state.data.resources.money.value).toBe(money - 45);
	expect(game.data.roles.state.data.score).toBe(score + 6);
});

test('resolves stimulus package choice branches for each class', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-4-2';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const money = game.data.roles.state.data.resources.money.value;
	const workingLegitimacy = game.data.roles.state.data.legitimacy.workingClass;
	const middleLegitimacy = game.data.roles.state.data.legitimacy.middleClass;
	const capitalistLegitimacy = game.data.roles.state.data.legitimacy.capitalist;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'choice',
		optionIndex: 1,
	});

	expect(resolved[1]).toMatchObject({
		type: 'money',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist],
		amount: 15,
	});
	expect(resolved[2]).toMatchObject({ targets: [RoleEnum.workingClass], amount: 1 });
	expect(resolved[3]).toMatchObject({ targets: [RoleEnum.middleClass], amount: 1 });
	expect(resolved[4]).toMatchObject({ targets: [RoleEnum.capitalist], amount: 1 });
	expect(game.data.roles.state.data.resources.money.value).toBe(money - 45);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.money, amount: 15 },
	]);
	expect(game.data.roles.state.data.benefits.middleClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.money, amount: 15 },
	]);
	expect(game.data.roles.state.data.benefits.capitalist).toEqual([
		{ type: 'resource', resource: ResourceEnum.money, amount: 15 },
	]);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(workingLegitimacy + 1);
	expect(game.data.roles.state.data.legitimacy.middleClass).toBe(middleLegitimacy + 1);
	expect(game.data.roles.state.data.legitimacy.capitalist).toBe(capitalistLegitimacy + 1);
});

test('resolves event resource target splits with targeted rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-1-1';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const money = game.data.roles.state.data.resources.money.value;
	const influence = game.data.roles.state.data.resources.influence.value;
	const workingLegitimacy = game.data.roles.state.data.legitimacy.workingClass;
	const capitalistLegitimacy = game.data.roles.state.data.legitimacy.capitalist;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});

	expect(effects[0]).toMatchObject({ applied: true, targets: [eventId] });
	expect(effects[1]).toMatchObject({ type: 'money', action: 'spend', applied: true, amount: 25 });
	expect(effects[2]).toMatchObject({
		type: 'resource',
		action: 'provide',
		applied: false,
		amount: 3,
		note: 'resource target split needs table input',
	});

	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[2].effect, {
		type: 'resource-target-split',
		resource: ResourceEnum.influence,
		amounts: {
			workingClass: 2,
			capitalist: 1,
		},
	});

	expect(resolved[0]).toMatchObject({
		type: 'resource',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 2,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 2,
	});
	expect(resolved[2]).toMatchObject({
		type: 'resource',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount: 1,
	});
	expect(resolved[3]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount: 1,
	});
	expect(game.data.roles.state.data.resources.money.value).toBe(money - 25);
	expect(game.data.roles.state.data.resources.influence.value).toBe(influence - 3);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(workingLegitimacy + 2);
	expect(game.data.roles.state.data.legitimacy.capitalist).toBe(capitalistLegitimacy + 1);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.influence, amount: 2 },
	]);
	expect(game.data.roles.state.data.benefits.capitalist).toEqual([
		{ type: 'resource', resource: ResourceEnum.influence, amount: 1 },
	]);
});

test('resolves fixed-count event money target selections with chosen rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-1-2';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const money = game.data.roles.state.data.resources.money.value;
	const workingLegitimacy = game.data.roles.state.data.legitimacy.workingClass;
	const middleLegitimacy = game.data.roles.state.data.legitimacy.middleClass;
	const capitalistLegitimacy = game.data.roles.state.data.legitimacy.capitalist;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});

	expect(effects).toHaveLength(2);
	expect(effects[1]).toMatchObject({
		type: 'money',
		action: 'provide',
		applied: false,
		amount: 25,
		note: 'money target selection needs table input',
	});

	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'money-target-selection',
		targets: [RoleEnum.workingClass, RoleEnum.middleClass],
	});

	expect(resolved[0]).toMatchObject({
		type: 'money',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 25,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 1,
	});
	expect(resolved[2]).toMatchObject({
		type: 'money',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.middleClass],
		amount: 25,
	});
	expect(resolved[3]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.middleClass],
		amount: 1,
	});
	expect(game.data.roles.state.data.resources.money.value).toBe(money - 50);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.money, amount: 25 },
	]);
	expect(game.data.roles.state.data.benefits.middleClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.money, amount: 25 },
	]);
	expect(game.data.roles.state.data.benefits.capitalist).toEqual([]);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(workingLegitimacy + 1);
	expect(game.data.roles.state.data.legitimacy.middleClass).toBe(middleLegitimacy + 1);
	expect(game.data.roles.state.data.legitimacy.capitalist).toBe(capitalistLegitimacy);
});

test('resolves Infant Industry with target branch, cost payment, and required middle workers', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-4';
	const companyId = 'm-regional-radio-station-1';
	const influenceWorker = game.data.roles.middleClass.newWorker(ResourceEnum.influence);
	game.data.roles.middleClass.data.companyMarket = [companyId];
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const cost = game.getCompanyDefinition(companyId).cost;
	const stateMoney = game.data.roles.state.data.resources.money.value;
	const legitimacy = game.data.roles.state.data.legitimacy.middleClass;
	const companyCount = game.data.roles.middleClass.data.companies.length;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const branch = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'choice',
		optionIndex: 0,
	});

	expect(branch[0]).toMatchObject({ type: 'choice', applied: true, amount: 0 });
	expect(branch[1]).toMatchObject({
		type: 'company',
		action: 'build',
		applied: false,
		targets: [RoleEnum.middleClass],
		note: 'company choice needs table input',
	});
	expect(branch[2]).toMatchObject({
		type: 'money',
		action: 'pay',
		applied: false,
		targets: [RoleEnum.state],
		note: 'company cost needs table input',
	});
	expect(branch[3]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.middleClass],
		amount: 1,
	});

	const [built] = resolvePendingCardEffect(game, RoleEnum.state, branch[1].effect, {
		type: 'company',
		companyId,
	});
	const [paid] = resolvePendingCardEffect(game, RoleEnum.state, branch[2].effect, {
		type: 'cost',
		cost,
	});
	const builtCompany = game.data.roles.middleClass.company(companyId);

	expect(built).toMatchObject({ applied: true, targets: [companyId], amount: 1 });
	expect(paid).toMatchObject({ applied: true, targets: [RoleEnum.state], amount: cost });
	expect(game.data.roles.middleClass.data.companyMarket).not.toContain(companyId);
	expect(game.data.roles.middleClass.data.companies).toHaveLength(companyCount + 1);
	expect(builtCompany.workers).toEqual([influenceWorker]);
	expect(game.getWorkerById(influenceWorker).worker).toMatchObject({ company: companyId, committed: true });
	expect(game.data.roles.state.data.resources.money.value).toBe(stateMoney - cost);
	expect(game.data.roles.state.data.legitimacy.middleClass).toBe(legitimacy + 1);
});

test('resolves Civil Unrest with another player choosing the proposed bill', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-5';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const legitimacy = game.data.roles.state.data.legitimacy.workingClass;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const branch = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'choice',
		optionIndex: 0,
	});

	expect(branch[0]).toMatchObject({ type: 'choice', applied: true, amount: 0 });
	expect(branch[1]).toMatchObject({
		type: 'policy',
		action: 'propose',
		applied: false,
		note: 'policy choice needs table input',
	});
	expect(branch[1].effect).toMatchObject({ type: 'policy', chosenBy: RoleEnum.workingClass });
	expect(branch[2]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 2,
	});

	const [proposed] = resolvePendingCardEffect(game, RoleEnum.state, branch[1].effect, {
		type: 'policy',
		policy: PolicyEnum.immigration,
		value: 2,
	});

	expect(proposed).toMatchObject({ applied: true, targets: [PolicyEnum.immigration], amount: 2 });
	expect(game.data.board.policyProposals.immigration).toEqual({ role: RoleEnum.state, value: 2 });
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(legitimacy + 2);
});

test('resolves event resource purchases split across source classes', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-3-1';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	game.data.roles.middleClass.data.resources.healthcare.add(3);
	const stateHealthcare = game.data.roles.state.data.resources.healthcare.value;
	const stateMoney = game.data.roles.state.data.resources.money.value;
	const middleHealthcare = game.data.roles.middleClass.data.resources.healthcare.value;
	const middleMoney = game.data.roles.middleClass.data.resources.money.value;
	const price = game.data.roles.middleClass.getPrice(ResourceEnum.healthcare);
	const legitimacy = game.data.roles.state.data.legitimacy.middleClass;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'resource-source-split',
		amounts: {
			middleClass: 3,
		},
	});

	expect(effects[1]).toMatchObject({
		type: 'resource',
		action: 'buy',
		applied: false,
		targets: [RoleEnum.middleClass],
		amount: 3,
		note: 'resource source split needs table input',
	});
	expect(resolved[0]).toMatchObject({
		type: 'resource',
		action: 'buy',
		applied: true,
		targets: [RoleEnum.middleClass],
		amount: 3,
		note: `paid ${price * 3} money`,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.middleClass],
		amount: 1,
	});
	expect(game.data.roles.state.data.resources.healthcare.value).toBe(stateHealthcare + 3);
	expect(game.data.roles.state.data.resources.money.value).toBe(stateMoney - price * 3);
	expect(game.data.roles.middleClass.data.resources.healthcare.value).toBe(middleHealthcare - 3);
	expect(game.data.roles.middleClass.data.resources.money.value).toBe(middleMoney + price * 3);
	expect(game.data.roles.state.data.legitimacy.middleClass).toBe(legitimacy + 1);
});

test('resolves event luxury purchases with targeted bought-resource rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-3-4';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	game.data.roles.capitalist.data.resources.luxury.add(3);
	const stateLuxury = game.data.roles.state.data.resources.luxury.value;
	const stateMoney = game.data.roles.state.data.resources.money.value;
	const capitalistLuxury = game.data.roles.capitalist.data.resources.luxury.value;
	const capitalistMoney = game.data.roles.capitalist.data.resources.money.value;
	const price = game.data.roles.capitalist.getPrice(ResourceEnum.luxury);
	const legitimacy = game.data.roles.state.data.legitimacy.capitalist;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'resource-source-split',
		amounts: {
			capitalist: 3,
		},
	});

	expect(effects[1]).toMatchObject({
		type: 'resource',
		action: 'buy',
		applied: false,
		targets: [RoleEnum.capitalist],
		amount: 3,
		note: 'resource source split needs table input',
	});
	expect(resolved[0]).toMatchObject({
		type: 'resource',
		action: 'buy',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount: 3,
		note: `paid ${price * 3} money`,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount: 1,
	});
	expect(game.data.roles.state.data.resources.luxury.value).toBe(stateLuxury + 3);
	expect(game.data.roles.state.data.resources.money.value).toBe(stateMoney - price * 3);
	expect(game.data.roles.capitalist.data.resources.luxury.value).toBe(capitalistLuxury - 3);
	expect(game.data.roles.capitalist.data.resources.money.value).toBe(capitalistMoney + price * 3);
	expect(game.data.roles.state.data.legitimacy.capitalist).toBe(legitimacy + 1);
});

test('limits State event resource purchases to available storage', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-3-1';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	game.data.roles.middleClass.data.resources.healthcare.add(3);
	game.data.roles.state.data.resources.healthcare.add(game.getStateResourceAvailable(ResourceEnum.healthcare) - 1);

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});

	expect(effects[1]).toMatchObject({
		type: 'resource',
		action: 'buy',
		applied: false,
		amount: 1,
		note: 'resource source split needs table input',
	});
	const rejected = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'resource-source-split',
		amounts: { middleClass: 2 },
	});
	expect(rejected[0]).toMatchObject({
		type: 'resource',
		action: 'buy',
		applied: false,
		amount: 2,
		note: 'resource source split exceeds limit',
	});
});

test('rejects direct State resource buys above storage capacity', () => {
	const game = setupGame();
	game.data.roles.capitalist.data.resources.luxury.add(1);
	game.data.roles.state.data.resources.luxury.add(game.getStateResourceAvailable(ResourceEnum.luxury));

	const [effect] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([
			{
				type: 'resource',
				action: 'buy',
				resource: ResourceEnum.luxury,
				amount: 1,
				source: RoleEnum.capitalist,
				target: RoleEnum.state,
			},
		]),
	);

	expect(effect).toMatchObject({
		type: 'resource',
		action: 'buy',
		applied: false,
		amount: 1,
		note: 'state storage full',
	});
	expect(game.data.roles.state.data.resources.luxury.value).toBe(game.getStateResourceCapacity(ResourceEnum.luxury));
	expect(game.data.roles.capitalist.data.resources.luxury.value).toBeGreaterThan(0);
});

test('resolves event voting cube splits with targeted rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-1-5';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const money = game.data.roles.state.data.resources.money.value;
	const workingAvailable = game.data.roles.workingClass.data.availableVotingCubes;
	const capitalistAvailable = game.data.roles.capitalist.data.availableVotingCubes;
	const workingLegitimacy = game.data.roles.state.data.legitimacy.workingClass;
	const capitalistLegitimacy = game.data.roles.state.data.legitimacy.capitalist;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[2].effect, {
		type: 'vote-target-split',
		amounts: {
			workingClass: 2,
			capitalist: 2,
		},
	});

	expect(effects[1]).toMatchObject({ type: 'money', action: 'spend', applied: true, amount: 30 });
	expect(effects[2]).toMatchObject({
		type: 'vote',
		action: 'add-cubes',
		applied: false,
		amount: 4,
		note: 'vote target split needs table input',
	});
	expect(resolved[0]).toMatchObject({
		type: 'vote',
		action: 'add-cubes',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 2,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 1,
	});
	expect(resolved[2]).toMatchObject({
		type: 'vote',
		action: 'add-cubes',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount: 2,
	});
	expect(resolved[3]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount: 1,
	});
	expect(game.data.roles.state.data.resources.money.value).toBe(money - 30);
	expect(game.data.roles.workingClass.data.availableVotingCubes).toBe(workingAvailable - 2);
	expect(game.data.roles.capitalist.data.availableVotingCubes).toBe(capitalistAvailable - 2);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([{ type: 'voting-cube', amount: 2 }]);
	expect(game.data.roles.state.data.benefits.capitalist).toEqual([{ type: 'voting-cube', amount: 2 }]);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(workingLegitimacy + 1);
	expect(game.data.roles.state.data.legitimacy.capitalist).toBe(capitalistLegitimacy + 1);
});

test('resolves bundled event class choices with resources and voting cubes', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-3-5';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const influence = game.data.roles.state.data.resources.influence.value;
	const workingAvailable = game.data.roles.workingClass.data.availableVotingCubes;
	const legitimacy = game.data.roles.state.data.legitimacy.workingClass;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});

	expect(effects).toHaveLength(2);
	expect(effects[1]).toMatchObject({
		type: 'choice',
		applied: false,
		note: 'choice needs table input',
	});

	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'choice',
		optionIndex: 0,
	});

	expect(resolved[0]).toMatchObject({ type: 'choice', applied: true, amount: 0, note: 'Working Class' });
	expect(resolved[1]).toMatchObject({
		type: 'resource',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 1,
	});
	expect(resolved[2]).toMatchObject({
		type: 'vote',
		action: 'add-cubes',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 2,
	});
	expect(resolved[3]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 1,
	});
	expect(game.data.roles.state.data.resources.influence.value).toBe(influence - 1);
	expect(game.data.roles.workingClass.data.availableVotingCubes).toBe(workingAvailable - 2);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.influence, amount: 1 },
		{ type: 'voting-cube', amount: 2 },
	]);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(legitimacy + 1);
});

test('resolves target population fractions for event resource tasks', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-5-1';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const education = game.data.roles.state.data.resources.education.value;
	const legitimacy = game.data.roles.state.data.legitimacy.workingClass;
	const amount = Math.ceil(game.data.roles.workingClass.getPopulation() / 2);

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});

	expect(effects[0]).toMatchObject({ applied: true, targets: [eventId] });
	expect(effects[1]).toMatchObject({ type: 'resource', action: 'provide', applied: false });
	expect(effects).toHaveLength(2);

	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});

	expect(resolved[0]).toMatchObject({
		type: 'resource',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 1,
	});
	expect(game.data.roles.state.data.resources.education.value).toBe(education - amount);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.education, amount },
	]);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(legitimacy + 1);
});

test('resolves operational-company fractions for event resource tasks', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-1-3';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	game.data.roles.state.data.resources.luxury.add(4);
	const luxury = game.data.roles.state.data.resources.luxury.value;
	const legitimacy = game.data.roles.state.data.legitimacy.capitalist;
	const amount = Math.ceil(game.countOperationalCompanies(RoleEnum.capitalist) / 2);

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.capitalist,
	});

	expect(resolved[0]).toMatchObject({
		type: 'resource',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount: Math.floor(amount / 2),
	});
	expect(game.data.roles.state.data.resources.luxury.value).toBe(luxury - amount);
	expect(game.data.roles.state.data.legitimacy.capitalist).toBe(legitimacy + Math.floor(amount / 2));
	expect(game.data.roles.state.data.benefits.capitalist).toEqual([
		{ type: 'resource', resource: ResourceEnum.luxury, amount },
	]);
});

test('resolves fixed-resource event target rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-4-1';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const influence = game.data.roles.state.data.resources.influence.value;
	const legitimacy = game.data.roles.state.data.legitimacy.workingClass;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});

	expect(resolved[0]).toMatchObject({
		type: 'resource',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 2,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 1,
	});
	expect(game.data.roles.state.data.resources.influence.value).toBe(influence - 2);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(legitimacy + 1);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.influence, amount: 2 },
	]);
});

test('resolves targeted event money rewards from the provided amount', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-5-4';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const money = game.data.roles.state.data.resources.money.value;
	const score = game.data.roles.state.data.score;
	const amount = game.data.roles.workingClass.getPopulation() * 5;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});

	expect(resolved[0]).toMatchObject({
		type: 'money',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount,
	});
	expect(resolved[1]).toMatchObject({
		type: 'victory-points',
		action: 'gain',
		applied: true,
		targets: [RoleEnum.state],
		amount: Math.floor(amount / 15) * 2,
	});
	expect(game.data.roles.state.data.resources.money.value).toBe(money - amount);
	expect(game.data.roles.state.data.score).toBe(score + Math.floor(amount / 15) * 2);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.money, amount },
	]);
});

test('resolves operational-company event money rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-3-3';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const money = game.data.roles.state.data.resources.money.value;
	const score = game.data.roles.state.data.score;
	const amount = game.countOperationalCompanies(RoleEnum.capitalist) * 5;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.capitalist,
	});

	expect(resolved[0]).toMatchObject({
		type: 'money',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount,
	});
	expect(resolved[1]).toMatchObject({
		type: 'victory-points',
		action: 'gain',
		applied: true,
		targets: [RoleEnum.state],
		amount: Math.floor(amount / 15) * 2,
	});
	expect(game.data.roles.state.data.resources.money.value).toBe(money - amount);
	expect(game.data.roles.state.data.score).toBe(score + Math.floor(amount / 15) * 2);
	expect(game.data.roles.state.data.benefits.capitalist).toEqual([
		{ type: 'resource', resource: ResourceEnum.money, amount },
	]);
});

test('resolves public-sector worker event money tasks', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-5-2';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const publicSectorWorkers = game.data.roles.middleClass.data.workers.filter(worker => {
		if (!worker.company) return false;
		return game.getCompanyById(worker.company).roleName === RoleEnum.state;
	}).length;
	const amount = publicSectorWorkers * 5;
	const legitimacy = game.data.roles.state.data.legitimacy.middleClass;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.middleClass,
	});

	expect(resolved[0]).toMatchObject({
		type: 'money',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.middleClass],
		amount,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.middleClass],
		amount: Math.floor(amount / 15),
	});
	expect(game.data.roles.state.data.legitimacy.middleClass).toBe(legitimacy + Math.floor(amount / 15));
});

test('resolves population-or-company event resource tasks', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-3';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	game.data.roles.state.data.resources.food.add(10);
	const food = game.data.roles.state.data.resources.food.value;
	const amount = Math.ceil(game.countOperationalCompanies(RoleEnum.capitalist) / 2);

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const [resolved] = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.capitalist,
	});

	expect(resolved).toMatchObject({
		type: 'resource',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.capitalist],
		amount,
	});
	expect(game.data.roles.state.data.resources.food.value).toBe(food - amount);
	expect(game.data.roles.state.data.benefits.capitalist).toEqual([
		{ type: 'resource', resource: ResourceEnum.food, amount },
	]);
});

test('resolves combined-resource event tasks with targeted item rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-4-4';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	game.data.roles.state.data.resources.food.add(10);
	game.data.roles.state.data.resources.healthcare.add(10);
	const food = game.data.roles.state.data.resources.food.value;
	const healthcare = game.data.roles.state.data.resources.healthcare.value;
	const legitimacy = game.data.roles.state.data.legitimacy.workingClass;
	const amount = Math.max(Math.ceil(game.data.roles.workingClass.getPopulation() / 2), 2);
	const foodAmount = 1;
	const healthcareAmount = amount - foodAmount;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const [targeted] = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, targeted.effect, {
		type: 'resource-combination',
		amounts: {
			food: foodAmount,
			healthcare: healthcareAmount,
		},
	});

	expect(targeted).toMatchObject({
		type: 'resource-combination',
		action: 'provide',
		applied: false,
		amount,
		note: 'resource combination needs table input',
	});
	expect(resolved[0]).toMatchObject({
		type: 'resource-combination',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: Math.floor(amount / 2),
	});
	expect(game.data.roles.state.data.resources.food.value).toBe(food - foodAmount);
	expect(game.data.roles.state.data.resources.healthcare.value).toBe(healthcare - healthcareAmount);
	expect(game.data.roles.state.data.benefits.workingClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.food, amount: foodAmount },
		{ type: 'resource', resource: ResourceEnum.healthcare, amount: healthcareAmount },
	]);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(legitimacy + Math.floor(amount / 2));
});

test('resolves combined-resource event tasks with targeted VP item rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-5-5';
	game.data.roles.state.data.eventCards = [eventId];
	game.data.roles.state.data.resources.food.add(10);
	game.data.roles.state.data.resources.luxury.add(10);
	const food = game.data.roles.state.data.resources.food.value;
	const luxury = game.data.roles.state.data.resources.luxury.value;
	const score = game.data.roles.state.data.score;
	const amount = Math.max(Math.ceil(game.data.roles.middleClass.getPopulation() / 2), 2);
	const foodAmount = 1;
	const luxuryAmount = amount - foodAmount;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const [targeted] = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.middleClass,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, targeted.effect, {
		type: 'resource-combination',
		amounts: {
			food: foodAmount,
			luxury: luxuryAmount,
		},
	});

	expect(targeted).toMatchObject({
		type: 'resource-combination',
		action: 'provide',
		applied: false,
		amount,
		note: 'resource combination needs table input',
	});
	expect(resolved[0]).toMatchObject({
		type: 'resource-combination',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.middleClass],
		amount,
	});
	expect(resolved[1]).toMatchObject({
		type: 'victory-points',
		applied: true,
		targets: [RoleEnum.state],
		amount,
	});
	expect(game.data.roles.state.data.resources.food.value).toBe(food - foodAmount);
	expect(game.data.roles.state.data.resources.luxury.value).toBe(luxury - luxuryAmount);
	expect(game.data.roles.state.data.score).toBe(score + amount);
	expect(game.data.roles.state.data.benefits.middleClass).toEqual([
		{ type: 'resource', resource: ResourceEnum.food, amount: foodAmount },
		{ type: 'resource', resource: ResourceEnum.luxury, amount: luxuryAmount },
	]);
});

test('resolves combined-resource event tasks with fixed chosen rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-5-3';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	game.data.roles.state.data.resources.healthcare.add(10);
	game.data.roles.state.data.resources.education.add(10);
	const healthcare = game.data.roles.state.data.resources.healthcare.value;
	const education = game.data.roles.state.data.resources.education.value;
	const legitimacy = game.data.roles.state.data.legitimacy.workingClass;
	const amount = Math.max(Math.round(game.data.roles.workingClass.getPopulation() / 2), 2);
	const healthcareAmount = 1;
	const educationAmount = amount - healthcareAmount;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});
	const [targeted] = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'target-role',
		role: RoleEnum.workingClass,
	});
	const resolved = resolvePendingCardEffect(game, RoleEnum.state, targeted.effect, {
		type: 'resource-combination',
		amounts: {
			healthcare: healthcareAmount,
			education: educationAmount,
		},
	});

	expect(effects).toHaveLength(2);
	expect(resolved[0]).toMatchObject({
		type: 'resource-combination',
		action: 'provide',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount,
	});
	expect(resolved[1]).toMatchObject({
		type: 'state:legitimacy-increment',
		applied: true,
		targets: [RoleEnum.workingClass],
		amount: 1,
	});
	expect(game.data.roles.state.data.resources.healthcare.value).toBe(healthcare - healthcareAmount);
	expect(game.data.roles.state.data.resources.education.value).toBe(education - educationAmount);
	expect(game.data.roles.state.data.legitimacy.workingClass).toBe(legitimacy + 1);
});

test('rejects combined-resource event tasks with the wrong total', () => {
	const game = setupGame();
	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([
			{
				type: 'resource-combination',
				action: 'provide',
				resources: ['food', 'healthcare'],
				amount: 4,
				minimumEach: 1,
				target: RoleEnum.workingClass,
			},
		]),
	);

	const [resolved] = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'resource-combination',
		amounts: {
			food: 1,
			healthcare: 1,
		},
	});

	expect(resolved).toMatchObject({
		type: 'resource-combination',
		applied: false,
		amount: 2,
		note: 'resource combination total mismatch',
	});
});

test('performs selected event cards with parsed choice rewards', () => {
	const game = setupGame();
	const eventId = 'event-cards-grid-25-items-5-5-base-events-deck-163-pos-2-2';
	game.data.roles.state.data.eventDeck.drawById(eventId);
	game.data.roles.state.data.eventCards = [eventId];
	const money = game.data.roles.state.data.resources.money.value;
	const score = game.data.roles.state.data.score;

	const [pending] = applyCardEffects(
		game,
		RoleEnum.state,
		testCard([{ type: 'event', action: 'perform', amount: 1, target: 'event' }]),
	);
	const effects = resolvePendingCardEffect(game, RoleEnum.state, pending.effect, {
		type: 'event',
		cardId: eventId,
	});

	expect(effects[0]).toMatchObject({ applied: true, targets: [eventId] });
	expect(effects[1]).toMatchObject({ type: 'choice', applied: false, note: 'choice needs table input' });

	const resolved = resolvePendingCardEffect(game, RoleEnum.state, effects[1].effect, {
		type: 'choice',
		optionIndex: 1,
	});

	expect(resolved[0]).toMatchObject({ applied: true, amount: 1, note: 'Spend 30 money' });
	expect(game.data.roles.state.data.resources.money.value).toBe(money - 30);
	expect(game.data.roles.state.data.score).toBe(score + 4);
});

test('evaluates non-policy card requirements', () => {
	const game = setupGame();
	game.data.board.policyProposals.taxation = { role: RoleEnum.workingClass, value: 1 };

	expect(
		isCardRequirementMet(game, RoleEnum.workingClass, {
			type: 'proposed-bills',
			count: 1,
			operator: '>=',
		}),
	).toBe(true);
	expect(
		isCardRequirementMet(game, RoleEnum.capitalist, {
			type: 'companies',
			owner: 'self',
			operational: true,
			count: 1,
			operator: '>=',
		}),
	).toBe(true);
});
