import Game, { type GameState, type PendingImfPriceAdjustment, type ProductionStep } from './Game';
import Deck from './cards/Deck';
import {
	RoleEnum,
	type Player,
	type RoleName,
	type GamePhase,
	type PolicyName,
	type PolicyValue,
	type RoleNameNoState,
} from './types';

type AnyRecord = Record<string, any>;

export interface SerializedResource {
	value: number;
	loans?: number;
	revenue?: number;
	capital?: number;
}

export interface SerializedDeck {
	order: string[];
}

export interface SerializedBaseRoleData {
	score: number;
	usedActions: Array<'basic' | 'free'>;
	resources: Record<string, SerializedResource>;
	actionDeck: SerializedDeck;
	actionHand: string[];
	actionDiscard: string[];
}

export interface SerializedRoleState<Data extends AnyRecord = AnyRecord> {
	active: boolean;
	data: SerializedBaseRoleData & Data;
}

export interface SerializedGameSnapshot {
	version: 1;
	players: Player[];
	settings: Record<string, never>;
	phase: GamePhase;
	round: number;
	turn: number;
	currentRoleName: RoleName | null;
	productionStep: ProductionStep | null;
	pendingImfPriceAdjustment: PendingImfPriceAdjustment | null;
	winner: RoleName | null;
	winners: RoleName[];
	finalScores: Partial<Record<RoleName, number>>;
	laborMarketForIncomeTax: PolicyValue | null;
	board: {
		votingCubeBag: Record<RoleNameNoState, number>;
		revealedVotingCubes: RoleNameNoState[];
		revealedCards: {
			foreignMarket: string[];
			event: string[];
		};
		policies: Record<PolicyName, PolicyValue>;
		policyProposals: Partial<Record<PolicyName, { role: RoleName; value: PolicyValue }>>;
		policyProposalLocks?: Partial<Record<PolicyName, RoleName>>;
		lastDiscardedPolicyProposal?: null | { policy: PolicyName; role: RoleName; value: PolicyValue };
		availableInfluence: number;
		foreignMarketCard: string;
		businessDealCards: string[];
		decks: {
			foreignMarketDeck: SerializedDeck;
			businessDealDeck: SerializedDeck;
			immigrationDeck: SerializedDeck;
			loanDeck: SerializedDeck;
		};
	};
	roles: {
		[RoleEnum.workingClass]: SerializedRoleState<{
			prosperityIndex: SerializedResource;
			availableVotingCubes: number;
			workers: unknown[];
			availableWorkers: AnyRecord;
			strikeTokens: number;
			unions: AnyRecord;
			demonstration: boolean;
		}>;
		[RoleEnum.middleClass]: SerializedRoleState<{
			prosperityIndex: SerializedResource;
			availableVotingCubes: number;
			workers: unknown[];
			availableWorkers: AnyRecord;
			producedResources: Record<string, SerializedResource>;
			priceLevels: AnyRecord;
			storage: AnyRecord;
			companyDeck: SerializedDeck;
			companies: unknown[];
			companyMarket: string[];
			choosableSkilledWorkerId: number | null;
			marketRefreshAvailable: boolean;
		}>;
		[RoleEnum.capitalist]: SerializedRoleState<{
			availableVotingCubes: number;
			priceLevels: AnyRecord;
			storage: AnyRecord;
			companyDeck: SerializedDeck;
			companies: unknown[];
			companyMarket: string[];
			marketRefreshAvailable: boolean;
			automationTokens: number;
			freeTradeZoneResources: Record<string, SerializedResource>;
		}>;
		[RoleEnum.state]: SerializedRoleState<{
			legitimacy: Record<RoleNameNoState, number>;
			legitimacyTokens: Record<RoleNameNoState, number>;
			companyDeck: SerializedDeck;
			companies: unknown[];
			benefits: AnyRecord;
			benefitTurns: Record<RoleNameNoState, number | null>;
			eventDeck: SerializedDeck;
			eventCards: string[];
			eventDiscard: string[];
			politicalAgendaDeck: SerializedDeck;
			politicalAgendaCard: string | null;
			politicalAgendaDiscard: string[];
		}>;
	};
	nextWorkerId: number;
	nextActionIndex: number;
	currentActionIndex: number;
	actionQueue: Array<{ type: string; data?: unknown }>;
}

export function serializeGame(game: Game): SerializedGameSnapshot {
	const data = game.data;
	return {
		version: 1,
		players: clonePlain(data.players),
		settings: clonePlain(data.settings),
		phase: data.phase,
		round: data.round,
		turn: data.turn,
		currentRoleName: data.currentRoleName,
		productionStep: data.productionStep,
		pendingImfPriceAdjustment: clonePlain(data.pendingImfPriceAdjustment),
		winner: data.winner,
		winners: clonePlain(data.winners),
		finalScores: clonePlain(data.finalScores),
		laborMarketForIncomeTax: data.laborMarketForIncomeTax,
		board: {
			votingCubeBag: clonePlain(data.board.votingCubeBag),
			revealedVotingCubes: clonePlain(data.board.revealedVotingCubes),
			revealedCards: clonePlain(data.board.revealedCards),
			policies: clonePlain(data.board.policies),
			policyProposals: clonePlain(data.board.policyProposals),
			policyProposalLocks: clonePlain(data.board.policyProposalLocks),
			lastDiscardedPolicyProposal: clonePlain(data.board.lastDiscardedPolicyProposal),
			availableInfluence: data.board.availableInfluence,
			foreignMarketCard: data.board.foreignMarketCard,
			businessDealCards: clonePlain(data.board.businessDealCards),
			decks: {
				foreignMarketDeck: serializeDeck(data.board.decks.foreignMarketDeck),
				businessDealDeck: serializeDeck(data.board.decks.businessDealDeck),
				immigrationDeck: serializeDeck(data.board.decks.immigrationDeck),
				loanDeck: serializeDeck(data.board.decks.loanDeck),
			},
		},
		roles: {
			[RoleEnum.workingClass]: serializeWorkingClass(data.roles.workingClass),
			[RoleEnum.middleClass]: serializeMiddleClass(data.roles.middleClass),
			[RoleEnum.capitalist]: serializeCapitalist(data.roles.capitalist),
			[RoleEnum.state]: serializeState(data.roles.state),
		},
		nextWorkerId: data.nextWorkerId,
		nextActionIndex: data.nextActionIndex,
		currentActionIndex: data.currentActionIndex,
		actionQueue: clonePlain(data.actionQueue),
	};
}

export function createGameFromSnapshot(snapshot: SerializedGameSnapshot) {
	return hydrateGame(new Game({ players: clonePlain(snapshot.players) }), snapshot);
}

export function hydrateGame(game: Game, snapshot: SerializedGameSnapshot) {
	const data = game.data;
	data.players = clonePlain(snapshot.players);
	data.settings = clonePlain(snapshot.settings);
	data.phase = snapshot.phase;
	data.round = snapshot.round;
	data.turn = snapshot.turn;
	data.currentRoleName = snapshot.currentRoleName;
	data.productionStep = snapshot.productionStep ?? null;
	data.pendingImfPriceAdjustment = clonePlain(snapshot.pendingImfPriceAdjustment ?? null);
	data.winner = snapshot.winner;
	data.winners = clonePlain(snapshot.winners);
	data.finalScores = clonePlain(snapshot.finalScores);
	data.laborMarketForIncomeTax = snapshot.laborMarketForIncomeTax;
	data.board.votingCubeBag = clonePlain(snapshot.board.votingCubeBag);
	data.board.revealedVotingCubes = clonePlain(snapshot.board.revealedVotingCubes ?? []);
	data.board.revealedCards = clonePlain(snapshot.board.revealedCards ?? { foreignMarket: [], event: [] });
	data.board.policies = clonePlain(snapshot.board.policies);
	data.board.policyProposals = clonePlain(snapshot.board.policyProposals);
	data.board.policyProposalLocks = clonePlain(snapshot.board.policyProposalLocks ?? {});
	data.board.lastDiscardedPolicyProposal = clonePlain(snapshot.board.lastDiscardedPolicyProposal ?? null);
	data.board.availableInfluence = snapshot.board.availableInfluence;
	data.board.foreignMarketCard = snapshot.board.foreignMarketCard as GameState['board']['foreignMarketCard'];
	data.board.businessDealCards = clonePlain(snapshot.board.businessDealCards);
	hydrateDeck(data.board.decks.foreignMarketDeck, snapshot.board.decks.foreignMarketDeck);
	hydrateDeck(data.board.decks.businessDealDeck, snapshot.board.decks.businessDealDeck);
	hydrateDeck(data.board.decks.immigrationDeck, snapshot.board.decks.immigrationDeck);
	hydrateDeck(data.board.decks.loanDeck, snapshot.board.decks.loanDeck);
	hydrateWorkingClass(data.roles.workingClass, snapshot.roles.workingClass);
	hydrateMiddleClass(data.roles.middleClass, snapshot.roles.middleClass);
	hydrateCapitalist(data.roles.capitalist, snapshot.roles.capitalist);
	hydrateState(data.roles.state, snapshot.roles.state);
	data.nextWorkerId = snapshot.nextWorkerId;
	data.nextActionIndex = snapshot.nextActionIndex;
	data.currentActionIndex = snapshot.currentActionIndex;
	data.actionQueue = clonePlain(snapshot.actionQueue) as GameState['actionQueue'];
	return game;
}

function serializeWorkingClass(role: AnyRecord): SerializedGameSnapshot['roles']['workingClass'] {
	const data = role.data;
	return {
		active: role.active,
		data: {
			...serializeBaseData(data),
			prosperityIndex: serializeResource(data.prosperityIndex),
			availableVotingCubes: data.availableVotingCubes,
			workers: clonePlain(data.workers),
			availableWorkers: clonePlain(data.availableWorkers),
			strikeTokens: data.strikeTokens,
			unions: clonePlain(data.unions),
			demonstration: data.demonstration,
		},
	};
}

function serializeMiddleClass(role: AnyRecord): SerializedGameSnapshot['roles']['middleClass'] {
	const data = role.data;
	return {
		active: role.active,
		data: {
			...serializeBaseData(data),
			prosperityIndex: serializeResource(data.prosperityIndex),
			availableVotingCubes: data.availableVotingCubes,
			workers: clonePlain(data.workers),
			availableWorkers: clonePlain(data.availableWorkers),
			producedResources: serializeResourceRecord(data.producedResources),
			priceLevels: clonePlain(data.priceLevels),
			storage: clonePlain(data.storage),
			companyDeck: serializeDeck(data.companyDeck),
			companies: clonePlain(data.companies),
			companyMarket: clonePlain(data.companyMarket),
			choosableSkilledWorkerId: data.choosableSkilledWorkerId,
			marketRefreshAvailable: data.marketRefreshAvailable,
		},
	};
}

function serializeCapitalist(role: AnyRecord): SerializedGameSnapshot['roles']['capitalist'] {
	const data = role.data;
	return {
		active: role.active,
		data: {
			...serializeBaseData(data),
			availableVotingCubes: data.availableVotingCubes,
			priceLevels: clonePlain(data.priceLevels),
			storage: clonePlain(data.storage),
			companyDeck: serializeDeck(data.companyDeck),
			companies: clonePlain(data.companies),
			companyMarket: clonePlain(data.companyMarket),
			marketRefreshAvailable: data.marketRefreshAvailable,
			automationTokens: data.automationTokens,
			freeTradeZoneResources: serializeResourceRecord(data.freeTradeZoneResources),
		},
	};
}

function serializeState(role: AnyRecord): SerializedGameSnapshot['roles']['state'] {
	const data = role.data;
	return {
		active: role.active,
		data: {
			...serializeBaseData(data),
			legitimacy: clonePlain(data.legitimacy),
			legitimacyTokens: clonePlain(data.legitimacyTokens),
			companyDeck: serializeDeck(data.companyDeck),
			companies: clonePlain(data.companies),
			benefits: clonePlain(data.benefits),
			benefitTurns: clonePlain(data.benefitTurns),
			eventDeck: serializeDeck(data.eventDeck),
			eventCards: clonePlain(data.eventCards),
			eventDiscard: clonePlain(data.eventDiscard),
			politicalAgendaDeck: serializeDeck(data.politicalAgendaDeck),
			politicalAgendaCard: data.politicalAgendaCard,
			politicalAgendaDiscard: clonePlain(data.politicalAgendaDiscard),
		},
	};
}

function serializeBaseData(data: AnyRecord): SerializedBaseRoleData {
	return {
		score: data.score,
		usedActions: clonePlain(data.usedActions),
		resources: serializeResourceRecord(data.resources),
		actionDeck: serializeDeck(data.actionDeck),
		actionHand: clonePlain(data.actionHand),
		actionDiscard: clonePlain(data.actionDiscard),
	};
}

function hydrateWorkingClass(role: AnyRecord, snapshot: SerializedGameSnapshot['roles']['workingClass']) {
	role.active = snapshot.active;
	const data = role.data;
	hydrateBaseData(data, snapshot.data);
	hydrateResource(data.prosperityIndex, snapshot.data.prosperityIndex);
	data.availableVotingCubes = snapshot.data.availableVotingCubes;
	data.workers = clonePlain(snapshot.data.workers);
	data.availableWorkers = clonePlain(snapshot.data.availableWorkers);
	data.strikeTokens = snapshot.data.strikeTokens;
	data.unions = clonePlain(snapshot.data.unions);
	data.demonstration = snapshot.data.demonstration;
}

function hydrateMiddleClass(role: AnyRecord, snapshot: SerializedGameSnapshot['roles']['middleClass']) {
	role.active = snapshot.active;
	const data = role.data;
	hydrateBaseData(data, snapshot.data);
	hydrateResource(data.prosperityIndex, snapshot.data.prosperityIndex);
	data.availableVotingCubes = snapshot.data.availableVotingCubes;
	data.workers = clonePlain(snapshot.data.workers);
	data.availableWorkers = clonePlain(snapshot.data.availableWorkers);
	hydrateResourceRecord(data.producedResources, snapshot.data.producedResources);
	data.priceLevels = clonePlain(snapshot.data.priceLevels);
	data.storage = clonePlain(snapshot.data.storage);
	hydrateDeck(data.companyDeck, snapshot.data.companyDeck);
	data.companies = clonePlain(snapshot.data.companies);
	data.companyMarket = clonePlain(snapshot.data.companyMarket);
	data.choosableSkilledWorkerId = snapshot.data.choosableSkilledWorkerId ?? null;
	data.marketRefreshAvailable = snapshot.data.marketRefreshAvailable ?? false;
}

function hydrateCapitalist(role: AnyRecord, snapshot: SerializedGameSnapshot['roles']['capitalist']) {
	role.active = snapshot.active;
	const data = role.data;
	hydrateBaseData(data, snapshot.data);
	data.availableVotingCubes = snapshot.data.availableVotingCubes;
	data.priceLevels = clonePlain(snapshot.data.priceLevels);
	data.storage = clonePlain(snapshot.data.storage);
	hydrateDeck(data.companyDeck, snapshot.data.companyDeck);
	data.companies = clonePlain(snapshot.data.companies);
	data.companyMarket = clonePlain(snapshot.data.companyMarket);
	data.marketRefreshAvailable = snapshot.data.marketRefreshAvailable ?? false;
	data.automationTokens = snapshot.data.automationTokens;
	hydrateResourceRecord(data.freeTradeZoneResources, snapshot.data.freeTradeZoneResources);
}

function hydrateState(role: AnyRecord, snapshot: SerializedGameSnapshot['roles']['state']) {
	role.active = snapshot.active;
	const data = role.data;
	hydrateBaseData(data, snapshot.data);
	data.legitimacy = clonePlain(snapshot.data.legitimacy);
	data.legitimacyTokens = clonePlain(snapshot.data.legitimacyTokens);
	hydrateDeck(data.companyDeck, snapshot.data.companyDeck);
	data.companies = clonePlain(snapshot.data.companies);
	data.benefits = clonePlain(snapshot.data.benefits);
	data.benefitTurns = clonePlain(
		snapshot.data.benefitTurns ?? {
			[RoleEnum.workingClass]: null,
			[RoleEnum.middleClass]: null,
			[RoleEnum.capitalist]: null,
		},
	);
	hydrateDeck(data.eventDeck, snapshot.data.eventDeck);
	data.eventCards = clonePlain(snapshot.data.eventCards);
	data.eventDiscard = clonePlain(snapshot.data.eventDiscard);
	hydrateDeck(data.politicalAgendaDeck, snapshot.data.politicalAgendaDeck);
	data.politicalAgendaCard = snapshot.data.politicalAgendaCard;
	data.politicalAgendaDiscard = clonePlain(snapshot.data.politicalAgendaDiscard);
}

function hydrateBaseData(data: AnyRecord, snapshot: SerializedBaseRoleData) {
	data.score = snapshot.score;
	data.usedActions = clonePlain(snapshot.usedActions);
	hydrateResourceRecord(data.resources, snapshot.resources);
	hydrateDeck(data.actionDeck, snapshot.actionDeck);
	data.actionHand = clonePlain(snapshot.actionHand);
	data.actionDiscard = clonePlain(snapshot.actionDiscard);
}

function serializeResourceRecord(resources: AnyRecord) {
	return Object.fromEntries(Object.entries(resources).map(([key, resource]) => [key, serializeResource(resource)]));
}

function hydrateResourceRecord(resources: AnyRecord, snapshot: Record<string, SerializedResource>) {
	for (const [key, resource] of Object.entries(snapshot)) {
		if (!resources[key]) continue;
		hydrateResource(resources[key], resource);
	}
}

function serializeResource(resource: AnyRecord): SerializedResource {
	return {
		value: resource.value,
		loans: typeof resource.loans === 'number' ? resource.loans : undefined,
		revenue: typeof resource.revenue === 'number' ? resource.revenue : undefined,
		capital: typeof resource.capital === 'number' ? resource.capital : undefined,
	};
}

function hydrateResource(resource: AnyRecord, snapshot: SerializedResource) {
	if ('_value' in resource) resource._value = snapshot.value;
	if ('_loans' in resource) resource._loans = snapshot.loans ?? 0;
	if ('_revenue' in resource) resource._revenue = snapshot.revenue ?? 0;
	if ('_capital' in resource) resource._capital = snapshot.capital ?? 0;
}

function serializeDeck(deck: Deck<any>): SerializedDeck {
	return { order: [...((deck as AnyRecord).order ?? [])] };
}

function hydrateDeck(deck: Deck<any>, snapshot: SerializedDeck) {
	const order = [...snapshot.order];
	const map: AnyRecord = {};
	const cards = deck.cards as Array<{ id: string }>;
	for (const id of order) {
		const card = cards.find(item => item.id === id);
		if (!card) throw new Error(`Cannot hydrate ${id}; card is not in the original deck`);
		map[id] = card;
	}
	(deck as AnyRecord).order = order;
	(deck as AnyRecord).map = map;
}

function clonePlain<T>(value: T): T {
	if (value === undefined || value === null) return value;
	return JSON.parse(JSON.stringify(value));
}
