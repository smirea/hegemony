import _ from 'lodash';
import { z } from 'zod';

import {
	type Company,
	type CompanyCard,
	type CompanyTradeableResource,
	type Resource,
	ResourceEnumSchema,
	RoleEnum,
	type RoleNameNoState,
	RoleNameNoStateSchema,
} from '../types';
import createAction from '../utils/createAction';
import AbstractRole, { type BaseData } from './AbstractRole';
import {
	createAdjustWages,
	createPass,
	createPayLoan,
	createProposeBill,
	createSellToForeignMarket,
	createSkip,
} from './commonActions';
import { createCompany } from './commonMethods';
import Deck from '../cards/Deck';
import { stateCompanies } from '../cards/companyCards';
import ResourceManager from '../utils/ResourceManager';
import { createEventDeck, type EventCard } from '../cards/eventCards';
import { createPoliticalAgendaDeck, type PoliticalAgendaCard } from '../cards/politicalAgendaCards';

import type Game from '../Game';

type Benefit = { type: 'resource'; resource: Resource; amount: number } | { type: 'voting-cube'; amount: number };

interface StateData extends BaseData {
	legitimacy: Record<RoleNameNoState, number>;
	legitimacyTokens: Record<RoleNameNoState, number>;
	companyDeck: Deck<CompanyCard[]>;
	companies: Company[];
	benefits: Record<RoleNameNoState, Benefit[]>;
	benefitTurns: Record<RoleNameNoState, number | null>;
	resources: BaseData['resources'] & { personalInfluence: ResourceManager };
	eventDeck: Deck<EventCard[]>;
	eventCards: EventCard['id'][];
	eventDiscard: EventCard['id'][];
	politicalAgendaDeck: Deck<PoliticalAgendaCard[]>;
	politicalAgendaCard: PoliticalAgendaCard['id'] | null;
	politicalAgendaDiscard: PoliticalAgendaCard['id'][];
}

export default class StateRole extends AbstractRole<typeof RoleEnum.state, StateData> {
	readonly id = RoleEnum.state;
	data: StateData;

	constructor(game: Game) {
		super(game);
		const base = this.createBaseState();
		this.data = {
			...base,
			resources: {
				...base.resources,
				personalInfluence: new ResourceManager({
					name: this.id + ':personalInfluence',
					value: 0,
				}),
			},
			usedActions: [],
			legitimacy: {
				[RoleEnum.workingClass]: 2,
				[RoleEnum.middleClass]: 2,
				[RoleEnum.capitalist]: 2,
			},
			legitimacyTokens: {
				[RoleEnum.workingClass]: 0,
				[RoleEnum.middleClass]: 0,
				[RoleEnum.capitalist]: 0,
			},
			companyDeck: new Deck('state companies', stateCompanies),
			companies: [],
			eventDeck: createEventDeck(),
			eventCards: [],
			eventDiscard: [],
			politicalAgendaDeck: createPoliticalAgendaDeck(),
			politicalAgendaCard: null,
			politicalAgendaDiscard: [],
			benefits: {
				[RoleEnum.workingClass]: [],
				[RoleEnum.middleClass]: [],
				[RoleEnum.capitalist]: [],
			},
			benefitTurns: {
				[RoleEnum.workingClass]: null,
				[RoleEnum.middleClass]: null,
				[RoleEnum.capitalist]: null,
			},
		};
	}

	company = createCompany(this);

	setupBoard() {
		this.data.resources.money.add(120);
		this.data.resources.influence.add(this.game.data.players.length === 2 ? 3 : 4);
		this.data.resources.healthcare.add(this.game.data.players.length === 2 ? 5 : 6);
		this.data.resources.education.add(this.game.data.players.length === 2 ? 5 : 6);
		if (this.active) this.data.resources.personalInfluence.add(1);
		if (this.active) {
			this.data.actionDeck.shuffle();
			this.refillActionHand();
			this.data.eventDeck.shuffle();
			this.revealEvents();
			this.data.politicalAgendaDeck.shuffle();
			this.revealPoliticalAgenda();
		}

		const draw = (id: string) => {
			this.data.companyDeck.drawById(id);
			return id;
		};

		const twoPlayerPublicCompanies = ['s-public-hospital-1', 's-public-university-1', 's-regional-tv-station-1'];
		const threeOrFourPlayerPublicCompanies = [
			's-university-hospital-1',
			's-technical-university-1',
			's-national-public-broadcasting-1',
		];
		const startingCompanies =
			this.game.data.players.length === 2 ? twoPlayerPublicCompanies : threeOrFourPlayerPublicCompanies;
		const unusedPublicCompanies =
			this.game.data.players.length === 2 ? threeOrFourPlayerPublicCompanies : twoPlayerPublicCompanies;
		unusedPublicCompanies.forEach(draw);

		this.data.companies = startingCompanies.map(id => ({
			id: draw(id),
			workers: [],
			wages: this.game.getWageId(),
		}));
	}

	setupRound(): void {
		this.data.resources.money.remove(this.data.resources.money.loans * 5, { canTakeLoans: true });
		if (this.active) {
			this.refillActionHand();
			this.revealEvents();
			this.revealPoliticalAgenda();
		}
		if (!this.active) {
			while (this.data.resources.money.loans > 0 && this.data.resources.money.value > 50) {
				this.data.resources.money.remove(50);
				this.data.resources.money.removeLoans(1);
			}
		}
	}

	revealEvents(count = 2) {
		if (this.data.eventCards.length) this.discardEvents();
		for (let i = 0; i < count && this.data.eventDeck.size > 0; ++i) {
			this.data.eventCards.push(this.data.eventDeck.draw().id);
		}
	}

	revealPoliticalAgenda() {
		if (this.data.politicalAgendaCard) this.data.politicalAgendaDiscard.push(this.data.politicalAgendaCard);
		if (!this.data.politicalAgendaDeck.size) {
			this.data.politicalAgendaCard = null;
			return;
		}
		this.data.politicalAgendaCard = this.data.politicalAgendaDeck.draw().id;
	}

	discardEvents() {
		this.data.eventDiscard.push(...this.data.eventCards);
		this.data.eventCards = [];
	}

	discardPoliticalAgenda() {
		if (!this.data.politicalAgendaCard) return;
		this.data.politicalAgendaDiscard.push(this.data.politicalAgendaCard);
		this.data.politicalAgendaCard = null;
	}

	getPrice(resource: CompanyTradeableResource) {
		switch (resource) {
			case 'food':
				return 12;
			case 'healthcare':
				return [0, 5, 10][this.game.getPolicy('healthcare')];
			case 'education':
				return [0, 5, 10][this.game.getPolicy('education')];
			case 'luxury':
				return 8;
			case 'influence':
				return 10;
		}
	}

	onBuyGoods(roleName: RoleNameNoState, resource: CompanyTradeableResource, count: number) {
		if (resource !== ResourceEnumSchema.enum.education && resource !== ResourceEnumSchema.enum.healthcare) return;
		const policy = this.game.data.board.policies[resource];
		switch (policy) {
			case 0:
				this.updateLegitimacy(roleName, Math.floor(count / 3));
				break;
			case 1:
				this.data.score += 1;
				break;
			case 2:
				// noop
				break;
		}
	}

	getBenefits(id: RoleNameNoState) {
		return this.data.benefits[id] || [];
	}

	receiveBenefits(id: RoleNameNoState) {
		const role = this.game.data.roles[id];
		for (const benefit of this.getBenefits(id)) {
			if (benefit.type === 'resource') {
				role.data.resources[benefit.resource].add(benefit.amount);
			} else if (benefit.type === 'voting-cube') {
				this.game.data.board.votingCubeBag[id] += benefit.amount;
			}
		}
		this.data.benefits[id] = [];
		this.data.benefitTurns[id] = null;
		this.data.score += 1;
	}

	updateLegitimacy(id: RoleNameNoState, amount: number) {
		this.data.legitimacy[id] = _.clamp(this.data.legitimacy[id] + amount, 1, 10);
	}

	basicActions = {
		...createPass(this),
		...createProposeBill(this),
		/** execute + gain rewards → discard Event Card */
		eventAction: createAction({
			playerInputSchema: z.string(),
			condition: () => [['hasEvents', this.data.eventCards.length > 0]],
			validateInput: cardId => [['eventOnBoard', this.data.eventCards.includes(cardId)]],
			run: cardId => {
				this.game.performStateEventAction(cardId);
			},
		}),
		...createSellToForeignMarket(this),
		/** 2x personal 🟣 to class → +1 that class's Legitimacy */
		meetWithPartyMps: createAction({
			playerInputSchema: RoleNameNoStateSchema,
			condition: () => [['hasVotingCubes', this.data.resources.personalInfluence.value >= 2]],
			run: target => {
				this.data.resources.personalInfluence.remove(2);
				this.updateLegitimacy(target, +1);
			},
		}),
		/** take 10¥ from each class → -1 Legitimacy from two lowest classes */
		extraTax: createAction({
			// input is only needed in the case of a tie
			// but since it's sometimes needed and sometimes not ...
			// just have the UI always send it
			playerInputSchema: z.tuple([RoleNameNoStateSchema, RoleNameNoStateSchema]),
			validateInput: targets => [
				['uniqueTargets', new Set(targets).size === targets.length],
				['lowestLegitimacyTargets', this.areLowestLegitimacyTargets(targets)],
			],
			run: ([roleA, roleB]) => {
				this.updateLegitimacy(roleA, -1);
				this.updateLegitimacy(roleB, -1);

				this.game.data.roles.workingClass.data.resources.money.remove(10, {
					canTakeLoans: true,
				});
				this.game.data.roles.middleClass.data.resources.money.remove(10, {
					canTakeLoans: true,
				});
				this.game.data.roles.capitalist.data.resources.money.remove(10, {
					canTakeLoans: true,
				});

				this.data.resources.money.add(30);
			},
		}),
		/** up to 3x media → personal 🟣 */
		campaign: createAction({
			condition: () => [['hasVotingCubes', this.data.resources.influence.value >= 1]],
			playerInputSchema: z.number().int().min(1).max(3),
			run: count => {
				const toAdd = Math.min(3, count, this.data.resources.influence.value);
				this.data.resources.influence.remove(toAdd);
				this.data.resources.personalInfluence.add(toAdd);
			},
		}),
	};

	freeActions = {
		...createSkip(this),
		...createAdjustWages(this),
		...createPayLoan(this),
	};

	private areLowestLegitimacyTargets(targets: [RoleNameNoState, RoleNameNoState]) {
		if (new Set(targets).size !== targets.length) return false;
		const selectedValues = targets.map(roleName => this.data.legitimacy[roleName]).toSorted((a, b) => a - b);
		const lowestValues = ([RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist] as RoleNameNoState[])
			.map(roleName => this.data.legitimacy[roleName])
			.toSorted((a, b) => a - b)
			.slice(0, 2);
		return selectedValues[0] === lowestValues[0] && selectedValues[1] === lowestValues[1];
	}
}
