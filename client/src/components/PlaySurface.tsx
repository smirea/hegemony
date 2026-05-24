import React from 'react';
import styled from '@emotion/styled';
import _ from 'lodash';
import { useHotkeys } from 'react-hotkeys-hook';
import {
	GamePhaseEnum,
	PolicyEnum,
	ResourceEnum,
	RoleEnum,
	WorkerTypeEnum,
	type BuyGoodsAndServicesSources,
	type Company,
	type CompanyCard,
	type CompanyTradeableResource,
	type CompanyWorker,
	type CompanyWorkerType,
	type Industry,
	type PolicyName,
	type PolicyValue,
	type Resource,
	type RoleName,
	type RoleNameNoWorkingClass,
	type TradeableResource,
	type WageId,
} from 'shared/logic/types';
import type { CoverNeedsInput, CoverNeedsSource, EventPenaltyTargets, ImfPriceAdjustments } from 'shared/logic/Game';
import { actionCardsByRole, type ActionCard } from 'shared/logic/cards/actionCards';

import { assetUrl, type GameRoom, type LoggedAction } from 'client/utils/api';
import colors, { colorsRGBA } from 'client/utils/colors';
import { DEBUG_ID, type PlayerView, useLocalStorage } from 'client/utils/storage';
import { type PhaseEvent, useGameController } from 'client/utils/useGame';
import {
	companyCapacity,
	companyStatus,
	currentRoleDone,
	eligibleAssignmentTargets,
	exportAnalytics,
	getAssignableWorkers,
	getUnemployedWorkers,
	getUnionStats,
	industryLabels,
	policyLabels,
	resourceLabels,
	roleLabels,
	roleMoneyValue,
	roleScore,
	wageLabels,
	workerLabel,
} from 'client/utils/gameView';

import ResourceIcon from './ResourceIcon';
import RoleIcon from './RoleIcon';
import AnyWorkerIcon from './icons/AnyWorkerIcon';
import MoneyResourceIcon from './icons/MoneyResourceIcon';
import WorkerIcon from './icons/WorkerIcon';

type WorkingMiddleRole = typeof RoleEnum.workingClass | typeof RoleEnum.middleClass;
type CompanyOwnerRole = typeof RoleEnum.middleClass | typeof RoleEnum.capitalist | typeof RoleEnum.state;
type PlayerClassRole = Exclude<RoleName, typeof RoleEnum.state>;
type PriceSetterRole = typeof RoleEnum.middleClass | typeof RoleEnum.capitalist;

const tradeableResources = [
	ResourceEnum.food,
	ResourceEnum.luxury,
	ResourceEnum.healthcare,
	ResourceEnum.education,
] as const;
const buyGoodsResources = [
	...tradeableResources,
	ResourceEnum.influence,
] as const satisfies readonly CompanyTradeableResource[];
const buyGoodsSources = [
	RoleEnum.capitalist,
	RoleEnum.middleClass,
	RoleEnum.state,
	'foreign-market',
] as const satisfies readonly BuyGoodsAndServicesSources[];
const playerClassRoles = [RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist] as const;
const allResources = [
	ResourceEnum.money,
	ResourceEnum.food,
	ResourceEnum.luxury,
	ResourceEnum.healthcare,
	ResourceEnum.education,
	ResourceEnum.influence,
] as const;
const skilledWorkerTypes = [
	ResourceEnum.food,
	ResourceEnum.healthcare,
	ResourceEnum.education,
	ResourceEnum.luxury,
	ResourceEnum.influence,
] as const satisfies readonly CompanyWorkerType[];
const ownerRoles = [RoleEnum.capitalist, RoleEnum.middleClass, RoleEnum.state] as const;
const workerMovementRoles = [RoleEnum.workingClass, RoleEnum.middleClass] as const;
const votingRoles = [RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist] as const;
const localPriceByLevel = {
	[ResourceEnum.food]: [9, 12, 15],
	[ResourceEnum.healthcare]: [5, 8, 10],
	[ResourceEnum.education]: [5, 8, 10],
	[ResourceEnum.luxury]: [5, 8, 10],
} as const satisfies Record<TradeableResource, readonly [number, number, number]>;

const PlaySurface: React.FC = () => {
	const controller = useGameController();
	const { game } = controller;
	const { actionLog, phaseEvents, phaseReviewOpen, dismissPhaseReview, showPhaseReview } = controller;
	const [roomId, setRoomId] = useLocalStorage('room-id', 'local-table');
	const [playerId] = useLocalStorage('player-id', DEBUG_ID ? `debug-${DEBUG_ID}` : 'browser-player');
	const [playerName, setPlayerName] = useLocalStorage('player-name', DEBUG_ID ? `Tester ${DEBUG_ID}` : 'Player');
	const [selectedView, setSelectedView] = useLocalStorage('selected-role', 'table' as PlayerView);
	const [testingMode, setTestingMode] = useLocalStorage('testing-mode', false);
	const [hoveredCard, setHoveredCard] = React.useState<ActionCard | null>(null);
	const [altZoom, setAltZoom] = React.useState(false);
	const effectiveView =
		selectedView && (selectedView === 'table' || game.activeRoleNames.includes(selectedView)) ? selectedView : 'table';
	const canControlRole = React.useCallback(
		(role: RoleName) => !!testingMode || effectiveView === role,
		[effectiveView, testingMode],
	);
	const handRole =
		game.data.phase === GamePhaseEnum.finished
			? null
			: game.data.currentRoleName && canControlRole(game.data.currentRoleName)
				? game.data.currentRoleName
				: effectiveView !== 'table'
					? effectiveView
					: (game.data.currentRoleName ?? game.activeRoleNames[0]);
	const selectedBoardRole =
		effectiveView === 'table'
			? (game.data.currentRoleName ?? game.activeRoleNames[0] ?? RoleEnum.workingClass)
			: effectiveView;
	const selectedRoomRole = effectiveView === 'table' || testingMode ? null : effectiveView;

	React.useEffect(() => {
		controller.connectRoom({
			roomId: (roomId ?? 'local-table').trim() || 'local-table',
			playerId: playerId ?? 'browser-player',
			playerName: (playerName ?? 'Player').trim() || 'Player',
			selectedRole: selectedRoomRole,
		});
	}, [controller.connectRoom, playerId, playerName, roomId, selectedRoomRole]);

	useHotkeys(
		't',
		event => {
			event.preventDefault();
			setTestingMode(current => !current);
		},
		{ enableOnFormTags: true, preventDefault: true },
		[setTestingMode],
	);

	useHotkeys(
		'alt',
		event => {
			event.preventDefault();
			setAltZoom(true);
		},
		{ enableOnFormTags: true, keydown: true, keyup: false, preventDefault: true },
		[],
	);

	useHotkeys('alt', () => setAltZoom(false), { enableOnFormTags: true, keydown: false, keyup: true }, []);

	React.useEffect(() => {
		const reset = () => setAltZoom(false);
		window.addEventListener('blur', reset);
		return () => {
			window.removeEventListener('blur', reset);
		};
	}, []);

	return (
		<Root>
			<PhaseBanner phase={game.data.phase} round={game.data.round} turn={game.data.turn} />
			<TopBar>
				<BrandBlock>
					<Title>Hegemony</Title>
					<Subtitle>
						{roomId} {DEBUG_ID ? `DEBUG_ID ${DEBUG_ID}` : ''}
					</Subtitle>
				</BrandBlock>
				<PhaseStrip>
					{Object.values(GamePhaseEnum)
						.filter(phase => phase !== GamePhaseEnum.setup)
						.map(phase => (
							<PhasePill key={phase} data-active={game.data.phase === phase}>
								{phase}
							</PhasePill>
						))}
				</PhaseStrip>
				<HeaderMetric>
					<span>Turn</span>
					<b>{game.data.turn || 1} / 5</b>
				</HeaderMetric>
				<HeaderMetric>
					<span>You</span>
					<b>{effectiveView === 'table' ? 'Table' : roleLabels[effectiveView]}</b>
				</HeaderMetric>
				<PrimaryButton type='button' data-testid='solo-run' onClick={controller.autoPlayFullGame}>
					Solo Run
				</PrimaryButton>
				<PlayerCount>
					{[2, 3, 4].map(count => (
						<button
							key={count}
							type='button'
							data-active={controller.playerCount === count}
							onClick={() => controller.resetGame(count)}
						>
							{count}P
						</button>
					))}
				</PlayerCount>
			</TopBar>

			<Layout>
				<MainColumn>
					<Scoreboard />
					<CompanyBoard />
					<BottomGrid>
						<PoliciesPanel />
						<ExportPanel />
						<MarketsPanel />
					</BottomGrid>
				</MainColumn>
				<SideColumn>
					<LobbyPanel
						roomId={roomId ?? 'local-table'}
						room={controller.room}
						playerId={playerId ?? 'browser-player'}
						playerName={playerName ?? 'Player'}
						selectedView={effectiveView}
						testingMode={!!testingMode}
						onRoomIdChange={setRoomId}
						onPlayerNameChange={setPlayerName}
						onSelectedViewChange={setSelectedView}
						onTestingModeChange={setTestingMode}
					/>
					<PlayerBoardPanel role={selectedBoardRole} />
					<CurrentPlayerPanel
						canControlRole={canControlRole}
						selectedView={effectiveView}
						testingMode={!!testingMode}
					/>
					<ElectionsPanel />
					{game.data.phase !== GamePhaseEnum.finished ? <ManualAdjustmentPanel /> : null}
					<TableMenuPanel phaseEventCount={phaseEvents.length} onShowReview={showPhaseReview} />
				</SideColumn>
			</Layout>
			<PersistentHandDock
				role={handRole}
				canPlay={!!handRole && game.data.currentRoleName === handRole && canControlRole(handRole)}
				onHover={setHoveredCard}
				onLeave={() => setHoveredCard(null)}
			/>
			<CardZoomOverlay card={hoveredCard} open={altZoom && !!hoveredCard} />
			<PlayedCardFlash actionLog={actionLog} />
			<WorkerMovementFlash actionLog={actionLog} />
			<PhaseReviewPanel events={phaseEvents} open={phaseReviewOpen} onClose={dismissPhaseReview} />
		</Root>
	);
};

export default PlaySurface;

const Scoreboard: React.FC = () => {
	const { game } = useGameController();
	return (
		<ScoreRoot>
			{game.activeRoleNames.map(role => (
				<ScoreCard key={role} role={role} data-active={game.data.currentRoleName === role}>
					<RoleIcon role={role} size={1.8} />
					<div>
						<strong>{roleLabels[role]}</strong>
						<span>{roleScore(game, role)} VP</span>
					</div>
					<ResourceInline>
						<MoneyResourceIcon height={0.8} />
						{roleMoneyValue(game, role)}
					</ResourceInline>
				</ScoreCard>
			))}
		</ScoreRoot>
	);
};

const CompanyBoard: React.FC = () => {
	const { game } = useGameController();
	return (
		<BoardRoot>
			<BoardHeader>
				<div>
					<PanelTitle>Company Board</PanelTitle>
					<PanelSubtitle>Operational status, wages, production, open slots</PanelSubtitle>
				</div>
				<Legend>
					<span data-status='operational'>Operational</span>
					<span data-status='partial'>Partial</span>
					<span data-status='strike'>Strike</span>
					<span data-status='empty'>Open</span>
				</Legend>
			</BoardHeader>
			{ownerRoles.map(role => {
				const companies = game.data.roles[role].data.companies;
				const capacity = companyCapacity(role);
				return (
					<Sector key={role} role={role}>
						<SectorHeader>
							<div className='row' data-align='center' data-spacing='.5'>
								<RoleIcon role={role} size={1.75} />
								<strong>{roleLabels[role]}</strong>
							</div>
							<span>
								{companies.filter(company => game.isCompanyOperationalFor(company)).length} / {companies.length}{' '}
								operational
							</span>
						</SectorHeader>
						<CompanyGrid role={role}>
							{companies.map(company => (
								<CompanyTile key={company.id} company={company} owner={role} />
							))}
							{Array.from({ length: Math.max(0, capacity - companies.length) }, (_, index) => (
								<EmptyCompanySlot key={`${role}:${index}`} role={role}>
									+
								</EmptyCompanySlot>
							))}
						</CompanyGrid>
					</Sector>
				);
			})}
		</BoardRoot>
	);
};

const CompanyTile: React.FC<{ company: Company; owner: CompanyOwnerRole }> = ({ company, owner }) => {
	const { game } = useGameController();
	const def = game.getCompanyDefinition(company.id);
	const status = companyStatus(game, company);
	const production =
		def.production +
		(owner === RoleEnum.capitalist && (company.automationToken || def.fullyAutomated)
			? (def.productionFromAutomation ?? 0)
			: 0) +
		(owner === RoleEnum.middleClass && company.workers.length === def.workers.length
			? (def.productionFromOptionalWorkers ?? 0)
			: 0);

	return (
		<CompanyTileRoot industry={def.industry} data-status={status}>
			<CompanyTop>
				<strong title={def.name}>{def.name}</strong>
				<span>
					{def.cost}
					<MoneyResourceIcon height={0.58} />
				</span>
			</CompanyTop>
			<CompanyMiddle>
				<ProductionBadge industry={def.industry}>
					{production}
					<ResourceIcon name={def.industry} height={0.9} color='white' />
				</ProductionBadge>
				<WorkerSlots>
					{def.fullyAutomated ? (
						<AutoWorker>Auto</AutoWorker>
					) : (
						def.workers.map((slot, index) => {
							const workerId = company.workers[index];
							return (
								<WorkerSlot
									key={`${company.id}:${index}:${workerId ?? 'empty'}`}
									slotType={slot.type}
									worker={workerId ? game.getWorkerById(workerId).worker : null}
									optional={slot.optional}
								/>
							);
						})
					)}
				</WorkerSlots>
			</CompanyMiddle>
			<CompanyBottom>
				<WageStrip>
					{(['l1', 'l2', 'l3'] as const).map(wage => (
						<span key={wage} data-active={company.wages === wage} data-disabled={!game.isWageAllowed(wage)}>
							{wageLabels[wage]} {def.wages[wage] || '-'}
						</span>
					))}
				</WageStrip>
				{company.automationToken || def.fullyAutomated ? <SmallFlag>Machine</SmallFlag> : null}
				{company.strike ? <SmallFlag data-alert>Strike</SmallFlag> : null}
			</CompanyBottom>
		</CompanyTileRoot>
	);
};

const WorkerSlot: React.FC<{ slotType: CompanyWorkerType; worker: CompanyWorker | null; optional?: boolean }> = ({
	slotType,
	worker,
	optional,
}) => {
	const type = worker?.type ?? slotType;
	const title = worker
		? `${roleLabels[worker.role]} ${workerTypeLabel(worker.type)} worker`
		: `${optional ? 'Optional ' : ''}${workerTypeLabel(slotType)} slot`;
	return (
		<WorkerDot
			type={type}
			title={title}
			data-filled={!!worker}
			data-optional={optional}
			data-committed={!!worker?.committed}
			data-testid={worker ? `company-worker:${worker.id}` : undefined}
		>
			{worker ? (
				<WorkerIcon
					role={worker.role}
					type={worker.type}
					status={worker.committed ? 'committed' : 'uncommitted'}
					height={0.96}
				/>
			) : (
				<AnyWorkerIcon type={slotType} height={0.82} />
			)}
		</WorkerDot>
	);
};

const PoliciesPanel: React.FC = () => {
	const { game } = useGameController();
	const revealed = game.data.board.revealedVotingCubes;
	return (
		<Panel>
			<PanelTitle>Politics</PanelTitle>
			<PolicyGrid>
				{Object.entries(game.data.board.policies).map(([policy, value], index) => {
					const proposal = game.data.board.policyProposals[policy as PolicyName];
					const lockedBy = game.data.board.policyProposalLocks[policy as PolicyName];
					return (
						<PolicyTrack key={policy}>
							<PolicyNameCell policy={policy as PolicyName}>
								<span>{index + 1}</span>
								{policyLabels[policy as PolicyName]}
							</PolicyNameCell>
							{([0, 1, 2] as const).map(section => (
								<PolicyCell key={section} data-active={value === section}>
									{'ABC'[section]}
									{proposal?.value === section ? <RoleIcon role={proposal.role} size={1.05} /> : null}
									{lockedBy && value === section ? (
										<PolicyLockMark title={`Bills blocked by ${roleLabels[lockedBy]}`}>
											<RoleIcon role={lockedBy} size={0.82} />
										</PolicyLockMark>
									) : null}
								</PolicyCell>
							))}
						</PolicyTrack>
					);
				})}
			</PolicyGrid>
			<VoteBagStrip>
				{votingRoles.map(role => (
					<VoteCubeStat key={role} role={role}>
						<RoleIcon role={role} size={0.95} />
						<span>{game.data.board.votingCubeBag[role]}</span>
					</VoteCubeStat>
				))}
				{revealed.length ? (
					<VoteRevealStat>
						<span>Shown</span>
						{votingRoles.map(role => {
							const count = revealed.filter(cube => cube === role).length;
							return count ? (
								<VoteCubeStat key={role} role={role}>
									<RoleIcon role={role} size={0.85} />
									<span>{count}</span>
								</VoteCubeStat>
							) : null;
						})}
					</VoteRevealStat>
				) : null}
			</VoteBagStrip>
		</Panel>
	);
};

const ExportPanel: React.FC = () => {
	const { game } = useGameController();
	const card = game.foreignMarketCard;
	const image = assetUrl(card.frontImage);
	const rows = exportAnalytics(game);
	const revealed = game.data.board.revealedCards.foreignMarket.map(id =>
		game.data.board.decks.foreignMarketDeck.getOriginalCard(id),
	);
	return (
		<Panel>
			<PanelHeader>
				<div>
					<PanelTitle>Export Market</PanelTitle>
					<PanelSubtitle>{card.name}</PanelSubtitle>
				</div>
				{image ? <CardThumb src={image} alt={card.name} /> : null}
			</PanelHeader>
			<ExportRows>
				{rows.map(row => (
					<ExportRow key={row.key} data-positive={row.delta >= 0}>
						<ResourceIcon name={row.resource} height={1} />
						<span>
							{row.resources} {'->'} {row.money}
						</span>
						<b>{row.unitValue.toFixed(1)}</b>
						<small>
							#{row.rank}/{row.total} {row.delta >= 0 ? '+' : ''}
							{row.delta.toFixed(1)}
						</small>
					</ExportRow>
				))}
			</ExportRows>
			{revealed.length ? (
				<RevealedCardStrip>
					{revealed.map(card => (
						<RevealedCard key={card.id}>
							<span>Revealed</span>
							<b>{card.name}</b>
						</RevealedCard>
					))}
				</RevealedCardStrip>
			) : null}
		</Panel>
	);
};

const MarketsPanel: React.FC = () => {
	const { game } = useGameController();
	return (
		<Panel>
			<PanelTitle>Markets</PanelTitle>
			<MarketSection>
				<strong>Capitalist</strong>
				<MarketCards>
					{game.data.roles.capitalist.data.companyMarket.map(id => (
						<MiniCompany key={id} company={{ id, workers: [], wages: game.getWageId() }} />
					))}
				</MarketCards>
			</MarketSection>
			{game.data.roles.middleClass.active ? (
				<MarketSection>
					<strong>Middle Class</strong>
					<MarketCards>
						{game.data.roles.middleClass.data.companyMarket.map(id => (
							<MiniCompany key={id} company={{ id, workers: [], wages: game.getWageId() }} />
						))}
					</MarketCards>
				</MarketSection>
			) : null}
			<MarketSection>
				<strong>Business Deals</strong>
				<DealCards>
					{game.data.board.businessDealCards.map(id => {
						const card = game.data.board.decks.businessDealDeck.getOriginalCard(id);
						return (
							<DealCard key={id}>
								<b>{card.name}</b>
								<span>Cost {card.cost}</span>
								<small>
									Food {card.goods.food ?? 0} / Lux {card.goods.luxury ?? 0}
								</small>
							</DealCard>
						);
					})}
				</DealCards>
			</MarketSection>
		</Panel>
	);
};

const MiniCompany: React.FC<{ company: Company }> = ({ company }) => {
	const { game } = useGameController();
	const def = game.getCompanyDefinition(company.id);
	return (
		<MiniCompanyRoot industry={def.industry} title={def.name}>
			<strong>{def.name}</strong>
			<span>
				{def.production}
				<ResourceIcon name={def.industry} height={0.85} color='white' />
			</span>
		</MiniCompanyRoot>
	);
};

const PhaseBanner: React.FC<{ phase: string; round: number; turn: number }> = ({ phase, round, turn }) => {
	return (
		<PhaseBannerRoot key={`${phase}:${round}:${phase === GamePhaseEnum.action ? turn : 0}`}>
			<strong>{phase}</strong>
			<span>
				Round {round} / 5 {phase === GamePhaseEnum.action ? `- Turn ${turn || 1}` : ''}
			</span>
		</PhaseBannerRoot>
	);
};

const LobbyPanel: React.FC<{
	roomId: string;
	room: GameRoom | null;
	playerId: string;
	playerName: string;
	selectedView: PlayerView;
	testingMode: boolean;
	onRoomIdChange: (value: string) => void;
	onPlayerNameChange: (value: string) => void;
	onSelectedViewChange: (value: PlayerView) => void;
	onTestingModeChange: (value: boolean) => void;
}> = ({
	roomId,
	room,
	playerId,
	playerName,
	selectedView,
	testingMode,
	onRoomIdChange,
	onPlayerNameChange,
	onSelectedViewChange,
	onTestingModeChange,
}) => {
	const { game } = useGameController();
	const playersByRole = new Map(
		(room?.players ?? []).filter(player => player.role).map(player => [player.role, player]),
	);
	return (
		<LobbyRoot>
			<LobbyFields>
				<input value={roomId} aria-label='Room' onChange={event => onRoomIdChange(event.target.value)} />
				<input value={playerName} aria-label='Player' onChange={event => onPlayerNameChange(event.target.value)} />
			</LobbyFields>
			<RolePicker>
				<button type='button' data-active={selectedView === 'table'} onClick={() => onSelectedViewChange('table')}>
					Table
				</button>
				{game.activeRoleNames.map(role => (
					<button
						key={role}
						type='button'
						data-active={selectedView === role}
						data-claimed={playersByRole.has(role)}
						onClick={() => onSelectedViewChange(role)}
					>
						<RoleIcon role={role} size={1} />
						<span>{roleLabels[role]}</span>
						<RoleClaim data-self={playersByRole.get(role)?.id === playerId}>
							{playersByRole.get(role)?.name ?? 'Open'}
						</RoleClaim>
					</button>
				))}
			</RolePicker>
			<LobbyFooter>
				<label>
					<input type='checkbox' checked={testingMode} onChange={event => onTestingModeChange(event.target.checked)} />
					Testing mode
				</label>
				<span>
					{room ? `${room.players.length} in room · r${room.revision}` : 'Joining room'}
					{DEBUG_ID ? ` · ${DEBUG_ID}` : ''}
				</span>
			</LobbyFooter>
		</LobbyRoot>
	);
};

const PlayerBoardPanel: React.FC<{ role: RoleName }> = ({ role }) => {
	const { game } = useGameController();
	const data = game.data.roles[role].data as any;
	return (
		<RoleBoard role={role}>
			<RoleBoardHeader>
				<div className='row' data-align='center' data-spacing='.45'>
					<RoleIcon role={role} size={2.2} />
					<div>
						<PanelTitle>{roleLabels[role]} Board</PanelTitle>
						<PanelSubtitle>{role === game.data.currentRoleName ? 'Active turn' : 'Selected view'}</PanelSubtitle>
					</div>
				</div>
				<RoleBoardScore>{roleScore(game, role)} VP</RoleBoardScore>
			</RoleBoardHeader>
			<BoardMetricGrid>
				{role === RoleEnum.capitalist ? (
					<>
						<BoardMetric>
							<span>Revenue</span>
							<b>{data.resources.money.revenue}</b>
						</BoardMetric>
						<BoardMetric>
							<span>Capital</span>
							<b>{data.resources.money.capital}</b>
						</BoardMetric>
					</>
				) : (
					<BoardMetric>
						<span>Money</span>
						<b>{data.resources.money.value}</b>
					</BoardMetric>
				)}
				{allResources
					.filter(resource => resource !== ResourceEnum.money)
					.map(resource => (
						<BoardMetric key={resource}>
							<ResourceIcon name={resource} height={0.72} />
							<span>{resourceLabels[resource]}</span>
							<b>{data.resources[resource]?.value ?? 0}</b>
						</BoardMetric>
					))}
			</BoardMetricGrid>
			{role !== RoleEnum.state ? <StateBenefitSummary role={role} /> : null}
			{role === RoleEnum.workingClass || role === RoleEnum.middleClass ? <WorkerClassBoard role={role} /> : null}
			{role === RoleEnum.capitalist ? <CapitalistBoard /> : null}
			{role === RoleEnum.state ? <StateBoard /> : null}
		</RoleBoard>
	);
};

const StateBenefitSummary: React.FC<{ role: Exclude<RoleName, typeof RoleEnum.state> }> = ({ role }) => {
	const { game } = useGameController();
	if (!game.data.roles.state.active) return null;
	const benefits = game.data.roles.state.getBenefits(role);
	if (!benefits.length) return null;
	return (
		<MarketList>
			{benefits.map((benefit, index) => (
				<MarketItem key={`${benefit.type}:${index}`}>
					{benefit.type === 'voting-cube'
						? `${benefit.amount} voting cubes`
						: `${benefit.amount} ${resourceLabels[benefit.resource]}`}
				</MarketItem>
			))}
		</MarketList>
	);
};

const WorkerClassBoard: React.FC<{ role: WorkingMiddleRole }> = ({ role }) => {
	const { game } = useGameController();
	const roleData = game.data.roles[role];
	const workers = roleData.data.workers;
	const unemployed = getUnemployedWorkers(game, role);
	const prosperity = roleData.data.prosperityIndex.value;
	return (
		<BoardDetails>
			<BoardTrack label='Workers' min={10} max={30} value={workers.length} />
			<BoardTrack label='Population' min={3} max={10} value={roleData.getPopulation()} />
			<BoardTrack label='Prosperity' min={0} max={roleData.prosperityValues.length - 1} value={prosperity} />
			<BoardSmallGrid>
				<BoardMetric>
					<span>Unemployed</span>
					<b>{unemployed.length}</b>
				</BoardMetric>
				<BoardMetric>
					<span>Hand</span>
					<b>{roleData.data.actionHand.length}</b>
				</BoardMetric>
				<BoardMetric>
					<span>Loans</span>
					<b>{roleData.data.resources.money.loans}</b>
				</BoardMetric>
			</BoardSmallGrid>
			{role === RoleEnum.workingClass ? (
				<>
					<LaborPressureBoard />
					<UnionBoardReadiness />
				</>
			) : (
				<MiddleClassMarketBoard />
			)}
		</BoardDetails>
	);
};

const LaborPressureBoard: React.FC = () => {
	const { game } = useGameController();
	const workingClass = game.data.roles.workingClass;
	const unemployed = getUnemployedWorkers(game, RoleEnum.workingClass).length;
	const unions = workingClass.data.workers.filter(worker => worker.union).length;
	const openSlots = workingClass.countOpenWorkerSlots();
	const threshold = openSlots + 2;
	const active = workingClass.data.demonstration;
	const ready = workingClass.canDemonstrate();
	const allocation = game.getDefaultDemonstrationPenalty();
	const maxLoss = Object.values(allocation).reduce((sum, amount) => sum + (amount ?? 0), 0);
	const targets = game.activeRoleNames.filter(
		(roleName): roleName is RoleNameNoWorkingClass => roleName !== RoleEnum.workingClass,
	);
	return (
		<LaborPressurePanel data-active={active} data-ready={ready}>
			<LaborPressureHeader>
				<span>Labor Pressure</span>
				<b>{active ? 'Active' : ready ? 'Ready' : 'Quiet'}</b>
			</LaborPressureHeader>
			<BoardSmallGrid>
				<BoardMetric>
					<span>Need</span>
					<b>{threshold}</b>
				</BoardMetric>
				<BoardMetric>
					<span>Now</span>
					<b>{unemployed}</b>
				</BoardMetric>
				<BoardMetric>
					<span>VP Loss</span>
					<b>{maxLoss}</b>
				</BoardMetric>
			</BoardSmallGrid>
			<LaborPressureSplit>
				{targets.map(roleName => (
					<LaborPressureTarget key={roleName} role={roleName}>
						<RoleIcon role={roleName} size={0.82} />
						<span>{game.getDemonstrationPenaltyCapacity(roleName)} spaces</span>
						<b>-{allocation[roleName] ?? 0}</b>
					</LaborPressureTarget>
				))}
				<LaborPressureTarget role={RoleEnum.workingClass}>
					<RoleIcon role={RoleEnum.workingClass} size={0.82} />
					<span>{unions} unions</span>
					<b>+1</b>
				</LaborPressureTarget>
			</LaborPressureSplit>
		</LaborPressurePanel>
	);
};

const UnionBoardReadiness: React.FC = () => {
	const { game } = useGameController();
	return (
		<UnionBoardGrid>
			{getUnionStats(game).map(stat => (
				<UnionBadge key={stat.industry} data-ready={stat.ready} data-union={stat.hasUnion}>
					<WorkerIcon
						role={RoleEnum.workingClass}
						type={stat.industry}
						status={stat.hasUnion || stat.ready ? 'uncommitted' : 'empty'}
						height={1.05}
					/>
					<span>{industryLabels[stat.industry]}</span>
					<b>{stat.hasUnion ? 'Union' : stat.ready ? 'Ready' : `${stat.needed} needed`}</b>
				</UnionBadge>
			))}
		</UnionBoardGrid>
	);
};

const MiddleClassMarketBoard: React.FC = () => {
	const { game } = useGameController();
	const role = game.data.roles.middleClass;
	return (
		<MarketList>
			{role.data.companyMarket.map(cardId => (
				<MarketItem key={cardId}>{game.getCompanyDefinition(cardId).name}</MarketItem>
			))}
		</MarketList>
	);
};

const CapitalistBoard: React.FC = () => {
	const { game } = useGameController();
	const role = game.data.roles.capitalist;
	return (
		<BoardDetails>
			<BoardSmallGrid>
				<BoardMetric>
					<span>Companies</span>
					<b>
						{role.data.companies.length}/{companyCapacity(RoleEnum.capitalist)}
					</b>
				</BoardMetric>
				<BoardMetric>
					<span>Market</span>
					<b>{role.data.companyMarket.length}</b>
				</BoardMetric>
				<BoardMetric>
					<span>Loans</span>
					<b>{role.data.resources.money.loans}</b>
				</BoardMetric>
			</BoardSmallGrid>
			<MarketList>
				{role.data.companyMarket.slice(0, 4).map(cardId => (
					<MarketItem key={cardId}>{game.getCompanyDefinition(cardId).name}</MarketItem>
				))}
			</MarketList>
			<BoardSmallGrid>
				<BoardMetric>
					<span>FTZ Food</span>
					<b>{role.data.freeTradeZoneResources.food.value}</b>
				</BoardMetric>
				<BoardMetric>
					<span>FTZ Luxury</span>
					<b>{role.data.freeTradeZoneResources.luxury.value}</b>
				</BoardMetric>
			</BoardSmallGrid>
		</BoardDetails>
	);
};

const StateBoard: React.FC = () => {
	const { game } = useGameController();
	const role = game.data.roles.state;
	const legitimacy = role.data.legitimacy;
	return (
		<BoardDetails>
			<BoardSmallGrid>
				<BoardMetric>
					<span>Treasury</span>
					<b>{role.data.resources.money.value}</b>
				</BoardMetric>
				<BoardMetric>
					<span>Events</span>
					<b>{role.data.eventCards.length}</b>
				</BoardMetric>
				<BoardMetric>
					<span>Loans</span>
					<b>{role.data.resources.money.loans}</b>
				</BoardMetric>
			</BoardSmallGrid>
			{role.active ? (
				<BoardSmallGrid>
					{Object.entries(legitimacy).map(([roleName, value]) => (
						<BoardMetric key={roleName}>
							<span>{roleLabels[roleName as RoleName]}</span>
							<b>{value}</b>
						</BoardMetric>
					))}
				</BoardSmallGrid>
			) : null}
		</BoardDetails>
	);
};

const BoardTrack: React.FC<{ label: string; min: number; max: number; value: number }> = ({
	label,
	min,
	max,
	value,
}) => {
	const ticks = _.range(min, max + 1);
	return (
		<TrackRow>
			<span>{label}</span>
			<TrackTicks>
				{ticks.map(tick => (
					<TrackTick key={tick} data-active={tick === value} title={`${label} ${tick}`} />
				))}
			</TrackTicks>
			<b>{value}</b>
		</TrackRow>
	);
};

const ProductionDemonstrationPanel: React.FC<{ safe: (fn: () => void) => void }> = ({ safe }) => {
	const controller = useGameController();
	const { game, version } = controller;
	const targets = game.activeRoleNames.filter(
		(roleName): roleName is RoleNameNoWorkingClass => roleName !== RoleEnum.workingClass,
	);
	const defaultAllocation = React.useMemo(() => game.getDefaultDemonstrationPenalty(), [game, version]);
	const [allocation, setAllocation] = React.useState(defaultAllocation);
	React.useEffect(() => setAllocation(defaultAllocation), [defaultAllocation]);
	const capacities = Object.fromEntries(
		targets.map(roleName => [roleName, game.getDemonstrationPenaltyCapacity(roleName)]),
	) as Record<RoleNameNoWorkingClass, number>;
	const maxLoss = Math.min(
		game.getDemonstrationPenaltyTotal(),
		targets.reduce((sum, roleName) => sum + capacities[roleName], 0),
	);
	const assigned = targets.reduce((sum, roleName) => sum + (allocation[roleName] ?? 0), 0);
	const remaining = maxLoss - assigned;
	const setAmount = (roleName: RoleNameNoWorkingClass, amount: number) => {
		const otherAssigned = targets.reduce(
			(sum, target) => sum + (target === roleName ? 0 : (allocation[target] ?? 0)),
			0,
		);
		const requested = Number.isFinite(amount) ? Math.trunc(amount) : 0;
		const next = Math.min(capacities[roleName], Math.max(0, requested), Math.max(0, maxLoss - otherAssigned));
		setAllocation(current => ({ ...current, [roleName]: next }));
	};
	return (
		<DemoResolution>
			<div>
				<strong>Demonstration</strong>
				<span>
					{assigned}/{maxLoss} VP assigned
				</span>
			</div>
			<DemoAllocationGrid>
				{targets.map(roleName => {
					const value = allocation[roleName] ?? 0;
					return (
						<DemoAllocationRow key={roleName} role={roleName}>
							<RoleIcon role={roleName} size={1.12} />
							<div>
								<b>{roleLabels[roleName]}</b>
								<span>{capacities[roleName]} open spaces</span>
							</div>
							<button type='button' disabled={value <= 0} onClick={() => setAmount(roleName, value - 1)}>
								-
							</button>
							<input
								type='number'
								min={0}
								max={capacities[roleName]}
								value={value}
								onChange={event => setAmount(roleName, Number(event.target.value))}
							/>
							<button
								type='button'
								disabled={value >= capacities[roleName] || remaining <= 0}
								onClick={() => setAmount(roleName, value + 1)}
							>
								+
							</button>
						</DemoAllocationRow>
					);
				})}
			</DemoAllocationGrid>
			<ButtonRow>
				<button type='button' onClick={() => setAllocation(defaultAllocation)}>
					Auto
				</button>
				<PrimaryButton
					type='button'
					disabled={assigned !== maxLoss}
					onClick={() => safe(() => controller.beginProduction(allocation))}
				>
					Resolve & Produce
				</PrimaryButton>
			</ButtonRow>
		</DemoResolution>
	);
};

function normalizedPenaltyTargets(targets: readonly string[]) {
	return targets.filter((role): role is PlayerClassRole => isPlayerClassRole(role)).slice(0, 2);
}

const EventPenaltyPanel: React.FC<{ safe: (fn: () => void) => void }> = ({ safe }) => {
	const controller = useGameController();
	const { game } = controller;
	const choices = game.getPendingEventPenaltyChoices();
	const choiceKey = choices.map(choice => choice.eventId).join('|');
	const choiceIds = React.useMemo(() => new Set(choices.map(choice => choice.eventId)), [choiceKey]);
	const defaults = React.useMemo(
		() => Object.fromEntries(choices.map(choice => [choice.eventId, choice.defaultTargets])) as EventPenaltyTargets,
		[choiceKey],
	);
	const [targets, setTargets] = React.useState<EventPenaltyTargets>(defaults);

	React.useEffect(() => {
		setTargets(current => {
			const next = { ...defaults, ...current };
			for (const eventId of Object.keys(next)) {
				if (!choiceIds.has(eventId)) delete next[eventId];
			}
			return next;
		});
	}, [choiceIds, defaults]);

	const selectedTargets = (eventId: string) => normalizedPenaltyTargets(targets[eventId] ?? []);
	const resolvedTargets = Object.fromEntries(
		choices.map(choice => [choice.eventId, selectedTargets(choice.eventId)]),
	) as EventPenaltyTargets;
	const canResolve = choices.length > 0 && choices.every(choice => selectedTargets(choice.eventId).length === 2);
	const toggleTarget = (eventId: string, role: PlayerClassRole) => {
		setTargets(current => {
			const selected = normalizedPenaltyTargets(current[eventId] ?? []);
			const nextTargets = selected.includes(role)
				? selected.filter(target => target !== role)
				: [...selected.slice(Math.max(0, selected.length - 1)), role];
			return { ...current, [eventId]: nextTargets };
		});
	};

	return (
		<DemoResolution>
			<div>
				<strong>Event penalties</strong>
				<span>{choices.length} unresolved</span>
			</div>
			<EventPenaltyList>
				{choices.map(choice => {
					const selected = selectedTargets(choice.eventId);
					return (
						<EventPenaltyCard key={choice.eventId}>
							<div>
								<strong>{choice.name}</strong>
								<span>{selected.length}/2 classes</span>
							</div>
							<EventPenaltyRoles>
								{playerClassRoles.map(role => (
									<button
										key={role}
										type='button'
										data-selected={selected.includes(role)}
										onClick={() => toggleTarget(choice.eventId, role)}
									>
										<RoleIcon role={role} size={1} />
										<span>{roleLabels[role]}</span>
										<b>{game.data.roles.state.data.legitimacy[role]}</b>
									</button>
								))}
							</EventPenaltyRoles>
						</EventPenaltyCard>
					);
				})}
			</EventPenaltyList>
			<ButtonRow>
				<button type='button' onClick={() => setTargets(defaults)}>
					Auto
				</button>
				<PrimaryButton
					type='button'
					disabled={!canResolve}
					onClick={() => safe(() => controller.runScoring(resolvedTargets))}
				>
					Resolve Scoring
				</PrimaryButton>
			</ButtonRow>
		</DemoResolution>
	);
};

const CoverNeedsPanel: React.FC<{ safe: (fn: () => void) => void }> = ({ safe }) => {
	const controller = useGameController();
	const { game, version } = controller;
	const plans = React.useMemo(() => game.getCoverNeedsPlans(), [game, version]);
	const defaults = React.useMemo(
		() => Object.fromEntries(plans.map(plan => [plan.roleName, plan.defaultAllocation])) as CoverNeedsInput,
		[plans],
	);
	const defaultKey = JSON.stringify(defaults);
	const [allocations, setAllocations] = React.useState<CoverNeedsInput>(defaults);
	React.useEffect(() => setAllocations(defaults), [defaultKey]);

	const assignedFor = (roleName: WorkingMiddleRole) => {
		const allocation = allocations[roleName] ?? {};
		return Object.values(allocation).reduce((sum, amount) => sum + (amount ?? 0), 0);
	};
	const totalNeeded = plans.reduce((sum, plan) => sum + plan.requiredExternalFood, 0);
	const totalAssigned = plans.reduce((sum, plan) => sum + assignedFor(plan.roleName), 0);
	const canResolve = plans.every(plan => assignedFor(plan.roleName) === plan.requiredExternalFood);
	const setAmount = (
		roleName: WorkingMiddleRole,
		source: CoverNeedsSource,
		available: number,
		required: number,
		amount: number,
	) => {
		const currentAllocation = allocations[roleName] ?? {};
		const currentAmount = currentAllocation[source] ?? 0;
		const otherAssigned = assignedFor(roleName) - currentAmount;
		const requested = Number.isFinite(amount) ? Math.trunc(amount) : 0;
		const sourceLimit = source === 'foreign-market' ? required : available;
		const next = Math.min(sourceLimit, Math.max(0, requested), Math.max(0, required - otherAssigned));
		setAllocations(current => ({
			...current,
			[roleName]: {
				...current[roleName],
				[source]: next,
			},
		}));
	};

	return (
		<DemoResolution>
			<div>
				<strong>Cover needs</strong>
				<span>
					{totalAssigned}/{totalNeeded} external food assigned
				</span>
			</div>
			<CoverNeedsGrid>
				{plans.map(plan => {
					const assigned = assignedFor(plan.roleName);
					const allocation = allocations[plan.roleName] ?? {};
					return (
						<CoverNeedsCard key={plan.roleName} role={plan.roleName}>
							<CoverNeedsSummary>
								<RoleIcon role={plan.roleName} size={1.35} />
								<div>
									<b>{roleLabels[plan.roleName]}</b>
									<span>
										Pop {plan.population} / Own {plan.ownFood + plan.ownProducedFood} / Need {plan.requiredExternalFood}
									</span>
								</div>
								<strong>
									{assigned}/{plan.requiredExternalFood}
								</strong>
							</CoverNeedsSummary>
							{plan.requiredExternalFood > 0 ? (
								<CoverNeedsSourceList>
									{plan.sources.map(source => {
										const value = allocation[source.source] ?? 0;
										return (
											<CoverNeedsSourceRow key={source.source}>
												<div>
													<b>{coverNeedsSourceLabel(source.source)}</b>
													<span>
														{source.available} available / {source.price} each
													</span>
												</div>
												<button
													type='button'
													disabled={value <= 0}
													onClick={() =>
														setAmount(
															plan.roleName,
															source.source,
															source.available,
															plan.requiredExternalFood,
															value - 1,
														)
													}
												>
													-
												</button>
												<input
													type='number'
													min={0}
													max={source.source === 'foreign-market' ? plan.requiredExternalFood : source.available}
													value={value}
													onChange={event =>
														setAmount(
															plan.roleName,
															source.source,
															source.available,
															plan.requiredExternalFood,
															Number(event.target.value),
														)
													}
												/>
												<button
													type='button'
													disabled={
														value >=
															(source.source === 'foreign-market' ? plan.requiredExternalFood : source.available) ||
														assigned >= plan.requiredExternalFood
													}
													onClick={() =>
														setAmount(
															plan.roleName,
															source.source,
															source.available,
															plan.requiredExternalFood,
															value + 1,
														)
													}
												>
													+
												</button>
											</CoverNeedsSourceRow>
										);
									})}
								</CoverNeedsSourceList>
							) : (
								<CoverNeedsCovered>Covered from stored and produced food.</CoverNeedsCovered>
							)}
						</CoverNeedsCard>
					);
				})}
			</CoverNeedsGrid>
			<ButtonRow>
				<button type='button' onClick={() => setAllocations(defaults)}>
					Auto
				</button>
				<PrimaryButton
					type='button'
					disabled={!canResolve}
					onClick={() => safe(() => controller.resolveCoverNeeds(allocations))}
				>
					Resolve Production
				</PrimaryButton>
			</ButtonRow>
		</DemoResolution>
	);
};

function coverNeedsSourceLabel(source: CoverNeedsSource) {
	return source === 'foreign-market' ? 'Foreign Market' : roleLabels[source];
}

const ImfPriceAdjustmentPanel: React.FC<{ safe: (fn: () => void) => void }> = ({ safe }) => {
	const controller = useGameController();
	const { game } = controller;
	const pending = game.data.pendingImfPriceAdjustment;
	const defaults = pending?.defaults ?? {};
	const defaultKey = JSON.stringify(defaults);
	const [adjustments, setAdjustments] = React.useState<ImfPriceAdjustments>(defaults);
	React.useEffect(() => setAdjustments(defaults), [defaultKey]);
	if (!pending) return null;

	const setPrice = (roleName: PriceSetterRole, resource: TradeableResource, value: PolicyValue) => {
		setAdjustments(current => ({
			...current,
			[roleName]: {
				...current[roleName],
				[resource]: value,
			},
		}));
	};

	return (
		<DemoResolution>
			<div>
				<strong>IMF prices</strong>
				<span>{pending.changedPolicies.map(policy => policyLabels[policy]).join(', ')}</span>
			</div>
			<ImfPriceGrid>
				{pending.roles.map(roleName => (
					<ImfPriceCard key={roleName} role={roleName}>
						<CoverNeedsSummary>
							<RoleIcon role={roleName} size={1.35} />
							<div>
								<b>{roleLabels[roleName]}</b>
								<span>Optional local price changes</span>
							</div>
						</CoverNeedsSummary>
						{pending.resources.map(resource => (
							<ImfPriceRow key={resource}>
								<div>
									<b>{resourceLabels[resource]}</b>
									<span>Current {priceLevelText(resource, game.data.roles[roleName].data.priceLevels[resource])}</span>
								</div>
								<select
									data-testid={`imf-price-${roleName}-${resource}`}
									value={adjustments[roleName]?.[resource] ?? game.data.roles[roleName].data.priceLevels[resource]}
									onChange={event => setPrice(roleName, resource, Number(event.target.value) as PolicyValue)}
								>
									{([0, 1, 2] as const).map(level => (
										<option key={level} value={level}>
											{priceLevelText(resource, level)}
										</option>
									))}
								</select>
							</ImfPriceRow>
						))}
					</ImfPriceCard>
				))}
			</ImfPriceGrid>
			<ButtonRow>
				<button type='button' onClick={() => setAdjustments(defaults)}>
					Keep
				</button>
				<PrimaryButton
					type='button'
					data-testid='imf-price-resolve'
					onClick={() => safe(() => controller.resolveImfPriceAdjustments(adjustments))}
				>
					Resolve Prices
				</PrimaryButton>
			</ButtonRow>
		</DemoResolution>
	);
};

function priceLevelText(resource: TradeableResource, level: PolicyValue) {
	return `${['Low', 'Mid', 'High'][level]} ${localPriceByLevel[resource][level]}`;
}

const FinishedGamePanel: React.FC = () => {
	const { game } = useGameController();
	const winners = new Set(game.data.winners);
	const scores = game.activeRoleNames
		.map(role => ({
			role,
			score: game.data.finalScores[role] ?? roleScore(game, role),
		}))
		.sort((a, b) => b.score - a.score);
	const winnerText = game.data.winners.map(role => roleLabels[role]).join(', ') || 'No winner recorded';

	return (
		<CurrentPanel>
			<PanelHeader>
				<div>
					<PanelTitle>Final Results</PanelTitle>
					<PanelSubtitle>Round {game.data.round} complete</PanelSubtitle>
				</div>
				<FinalWinnerBadge>{winnerText}</FinalWinnerBadge>
			</PanelHeader>
			<FinalScoreList>
				{scores.map(({ role, score }) => (
					<FinalScoreRow key={role} role={role} data-winner={winners.has(role)}>
						<RoleIcon role={role} size={1.6} />
						<div>
							<strong>{roleLabels[role]}</strong>
							<span>{winners.has(role) ? 'Winner' : 'Final score'}</span>
						</div>
						<b>{score} VP</b>
					</FinalScoreRow>
				))}
			</FinalScoreList>
		</CurrentPanel>
	);
};

const CurrentPlayerPanel: React.FC<{
	canControlRole: (role: RoleName) => boolean;
	selectedView: PlayerView;
	testingMode: boolean;
}> = ({ canControlRole, selectedView, testingMode }) => {
	const controller = useGameController();
	const { game } = controller;
	const role = game.data.currentRoleName;
	const [error, setError] = React.useState<string | null>(null);
	const safe = (fn: () => void) => {
		try {
			fn();
			setError(null);
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		}
	};

	if (!role) {
		if (game.data.phase === GamePhaseEnum.finished) return <FinishedGamePanel />;
		const needsDemonstration =
			game.data.phase === GamePhaseEnum.production && game.data.roles.workingClass.data.demonstration;
		const needsCoverNeeds = game.data.phase === GamePhaseEnum.production && game.data.productionStep === 'coverNeeds';
		const needsImfPrices =
			game.data.phase === GamePhaseEnum.production &&
			game.data.productionStep === 'imfPrices' &&
			!!game.data.pendingImfPriceAdjustment;
		const needsEventPenalties =
			game.data.phase === GamePhaseEnum.scoring && game.getPendingEventPenaltyChoices().length > 0;
		return (
			<CurrentPanel>
				<PanelTitle>System Phase</PanelTitle>
				<PanelSubtitle>{game.data.phase}</PanelSubtitle>
				{needsDemonstration ? (
					<ProductionDemonstrationPanel safe={safe} />
				) : needsCoverNeeds ? (
					<CoverNeedsPanel safe={safe} />
				) : needsImfPrices ? (
					<ImfPriceAdjustmentPanel safe={safe} />
				) : needsEventPenalties ? (
					<EventPenaltyPanel safe={safe} />
				) : game.data.phase === GamePhaseEnum.production ? (
					<ButtonRow>
						<PrimaryButton type='button' onClick={() => safe(() => controller.beginProduction())}>
							Start Production
						</PrimaryButton>
						<button type='button' onClick={() => safe(controller.runProduction)}>
							Auto
						</button>
					</ButtonRow>
				) : game.data.phase === GamePhaseEnum.scoring ? (
					<PrimaryButton type='button' onClick={() => safe(controller.runScoring)}>
						Run Scoring
					</PrimaryButton>
				) : null}
			</CurrentPanel>
		);
	}

	const canControl = canControlRole(role);

	return (
		<CurrentPanel>
			<PanelHeader>
				<div className='row' data-align='center' data-spacing='.5'>
					<RoleIcon role={role} size={2.4} />
					<div>
						<PanelTitle>{roleLabels[role]}</PanelTitle>
						<PanelSubtitle>{game.data.roles[role].data.usedActions.join(' + ') || 'No actions used'}</PanelSubtitle>
					</div>
				</div>
				<PrimaryButton
					type='button'
					disabled={!canControl || !currentRoleDone(game)}
					onClick={() => safe(controller.finishCurrentRole)}
				>
					Next
				</PrimaryButton>
			</PanelHeader>
			<CardEffectStatus role={role} canResolve={canControl} />
			{canControl ? (
				<ActionControls role={role} safe={safe} />
			) : (
				<WaitingPanel>
					<strong>{roleLabels[role]} is taking this turn.</strong>
					<span>
						{selectedView === 'table'
							? 'Choose a role in the lobby, or enable testing mode to control every role.'
							: `You are seated as ${roleLabels[selectedView as RoleName]}.`}
					</span>
					{testingMode ? <span>Testing mode can control all roles.</span> : null}
				</WaitingPanel>
			)}
			{error ? <ErrorText>{error}</ErrorText> : null}
		</CurrentPanel>
	);
};

type CardEffectResultPayload = {
	type: string;
	action?: string;
	targets?: string[];
	amount: number;
	applied: boolean;
	effect?: unknown;
	note?: string;
};

type PendingPolicyEffect = {
	type: 'policy';
	action?: string;
	policy?: PolicyName;
	value?: PolicyValue | string;
	placement?: string;
	chosenBy?: PlayerClassRole;
	immediateVoteAllowed?: boolean;
};

type PendingChoiceEffect = {
	type: 'choice';
	options: string[];
	stateEffects: Array<{ type?: string; action?: string }>;
	cards?: Array<{ id: string; label: string }>;
};

type PendingTargetRoleEffect = {
	type: 'target-role';
	roles: PlayerClassRole[];
};

type PendingCardEffect = {
	type: 'card';
	cards: Array<{
		id: string;
		label: string;
		businessDeal?: { food: number; luxury: number; cost: number; tariffs: [number, number] };
	}>;
};

type PendingEventEffect = {
	type: 'event';
	events: Array<{ id: string; label: string }>;
};

type PendingImmediateVoteEffect = {
	type: 'immediate-vote';
	proposals: Array<{ policy: PolicyName; label: string; value: PolicyValue; proposer: RoleName }>;
};

type PendingCostEffect = {
	type: 'cost';
	cost: number;
	label: string;
};

type PendingStorageResourceEffect = {
	type: 'storage-resource';
	resources: readonly TradeableResource[];
};

type PendingResourceEffect = {
	type: 'resource';
	resources: readonly Resource[];
	effect: Record<string, unknown>;
	requiresSource: boolean;
	canChooseZero: boolean;
};

type PendingResourceCombinationEffect = {
	type: 'resource-combination';
	resources: Resource[];
	effect: Record<string, unknown>;
	total: number;
	minimumEach: number;
};

type PendingResourceSourceSplitEffect = {
	type: 'resource-source-split';
	resource: Resource;
	sources: Array<{ id: RoleName; label: string; available: number }>;
	max: number;
};

type PendingResourceTargetSplitEffect = {
	type: 'resource-target-split';
	resource: Resource;
	targets: Array<{ id: PlayerClassRole; label: string }>;
	max: number;
};

type PendingMoneyTargetSelectionEffect = {
	type: 'money-target-selection';
	targets: Array<{ id: PlayerClassRole; label: string }>;
	targetCount: number;
	amount: number;
};

type PendingVoteTargetSplitEffect = {
	type: 'vote-target-split';
	targets: Array<{ id: PlayerClassRole; label: string; available: number }>;
	total: number;
};

type PendingCompanyEffect = {
	type: 'company';
	companies: Array<{ id: string; label: string }>;
};

type PendingWorkerTypeEffect = {
	type: 'worker-type';
	workerTypes: readonly CompanyWorkerType[];
	roles: WorkingMiddleRole[];
	companies: Array<{ id: string; label: string }>;
	requiresCompany: boolean;
};

type PendingWorkerAssignmentEffect = {
	type: 'worker-assignment';
	workers: CompanyWorker[];
	companies: Array<{ id: string; label: string }>;
	max: number;
};

type PendingWorkerSelectionEffect = {
	type: 'worker-selection';
	workers: CompanyWorker[];
	max: number;
};

const CardEffectStatus: React.FC<{ role: RoleName; canResolve: boolean }> = ({ role, canResolve }) => {
	const { actionLog, game } = useGameController();
	const source = latestPendingCardEffectSource(actionLog, role);
	if (!source) return null;
	const { action, effects, playId, groupId, resolvedIndexes, pendingIndexes } = source;
	const pending = pendingIndexes.map(index => effects[index]);
	const resolvableIndex = pendingIndexes.find(index =>
		effectCanResolve(effects[index], game, role, actionLog, groupId),
	);
	return (
		<CardEffectResult data-pending={pending.length > 0}>
			<div>
				<strong>{action.label}</strong>
				<span>
					{effects.length - pending.length}/{effects.length} handled
				</span>
			</div>
			<EffectChipList>
				{effects.slice(0, 4).map((effect, index) => (
					<EffectChip
						key={`${effect.type}:${effect.action}:${index}`}
						data-applied={effect.applied || resolvedIndexes.has(index)}
					>
						{effect.action ? `${effect.type} ${effect.action}` : effect.type}
						{effect.amount ? ` ${effect.amount}` : ''}
						{effect.note ? ` · ${effect.note}` : ''}
					</EffectChip>
				))}
			</EffectChipList>
			{playId && canResolve && resolvableIndex != null ? (
				<CardEffectDecision
					role={role}
					playId={playId}
					sourceGroupId={groupId}
					effectIndex={resolvableIndex}
					effect={effects[resolvableIndex]}
				/>
			) : pending.length ? (
				<CardDecisionRoot data-testid='card-effect-decision'>
					<small>Manual table input still needed.</small>
				</CardDecisionRoot>
			) : null}
		</CardEffectResult>
	);
};

const CardEffectDecision: React.FC<{
	role: RoleName;
	playId: string;
	sourceGroupId: string;
	effectIndex: number;
	effect: CardEffectResultPayload;
}> = ({ role, playId, sourceGroupId, effectIndex, effect }) => {
	const controller = useGameController();
	const { game } = controller;
	const policySource = pendingPolicyEffect(effect);
	const choiceSource = pendingChoiceEffect(effect, game);
	const cardSource = pendingCardEffect(effect, game, role);
	const eventSource = pendingEventEffect(effect, game);
	const immediateVoteSource = pendingImmediateVoteEffect(effect, game);
	const costSource = pendingCostMoneyEffect(effect, game, controller.actionLog, sourceGroupId);
	const targetRoleSource = pendingTargetRoleEffect(effect, game);
	const resourceSource = pendingResourceEffect(effect);
	const resourceCombinationSource = pendingResourceCombinationEffect(effect, game, role);
	const resourceSourceSplitSource = pendingResourceSourceSplitEffect(effect, game, role);
	const resourceTargetSplitSource = pendingResourceTargetSplitEffect(effect, game);
	const moneyTargetSelectionSource = pendingMoneyTargetSelectionEffect(effect, game);
	const voteTargetSplitSource = pendingVoteTargetSplitEffect(effect, game);
	const storageResourceSource = pendingStorageResourceEffect(effect);
	const companySource = pendingCompanyEffect(effect, game, role);
	const workerTypeSource = pendingWorkerTypeEffect(effect, game, role);
	const workerAssignmentSource = pendingWorkerAssignmentEffect(effect, game);
	const workerSelectionSource = pendingWorkerSelectionEffect(effect, game);
	const policyOptions = policySource ? policyChoices(game, role, policySource) : [];
	const [policy, setPolicy] = React.useState<PolicyName>(policyOptions[0]?.policy ?? PolicyEnum.fiscalPolicy);
	const [value, setValue] = React.useState<PolicyValue>(policyOptions[0]?.values[0] ?? 0);
	const [optionIndex, setOptionIndex] = React.useState(0);
	const [choiceCardId, setChoiceCardId] = React.useState(choiceSource?.cards?.[0]?.id ?? '');
	const [cardId, setCardId] = React.useState(cardSource?.cards[0]?.id ?? '');
	const [cardDealSplit, setCardDealSplit] = React.useState({
		storageFood: 0,
		storageLuxury: 0,
		freeTradeZoneFood: 0,
		freeTradeZoneLuxury: 0,
	});
	const [eventCardId, setEventCardId] = React.useState(eventSource?.events[0]?.id ?? '');
	const [immediatePolicy, setImmediatePolicy] = React.useState<PolicyName>(
		immediateVoteSource?.proposals[0]?.policy ?? PolicyEnum.fiscalPolicy,
	);
	const [immediatePreferences, setImmediatePreferences] = React.useState<Record<string, Record<string, boolean>>>({});
	const [immediateInfluence, setImmediateInfluence] = React.useState<Record<string, Record<string, number>>>({});
	const [policyImmediateVote, setPolicyImmediateVote] = React.useState(false);
	const [policyPreferences, setPolicyPreferences] = React.useState<Record<string, boolean>>({});
	const [policyInfluence, setPolicyInfluence] = React.useState<Record<string, number>>({});
	const policyCanImmediateVote = policySource?.action === 'propose' && policySource.immediateVoteAllowed !== false;
	const policyImmediateVoteInfluence = policySource ? votingInfluenceAvailable(game, role) : 0;
	const usePolicyImmediateVote = policyCanImmediateVote && policyImmediateVote && policyImmediateVoteInfluence > 0;
	const [targetRole, setTargetRole] = React.useState<PlayerClassRole>(
		targetRoleSource?.roles[0] ?? RoleEnum.workingClass,
	);
	const [resource, setResource] = React.useState<Resource>(resourceSource?.resources[0] ?? ResourceEnum.food);
	const [resourceAmount, setResourceAmount] = React.useState(1);
	const [resourceSourceId, setResourceSourceId] = React.useState('');
	const [combinationAmounts, setCombinationAmounts] = React.useState<Record<string, number>>({});
	const [sourceSplitAmounts, setSourceSplitAmounts] = React.useState<Record<string, number>>({});
	const [targetSplitAmounts, setTargetSplitAmounts] = React.useState<Record<string, number>>({});
	const [moneySelectionTargets, setMoneySelectionTargets] = React.useState<PlayerClassRole[]>([]);
	const [voteSplitAmounts, setVoteSplitAmounts] = React.useState<Record<string, number>>({});
	const [storageResource, setStorageResource] = React.useState<TradeableResource>(
		storageResourceSource?.resources[0] ?? ResourceEnum.food,
	);
	const [companyId, setCompanyId] = React.useState(companySource?.companies[0]?.id ?? '');
	const [workerType, setWorkerType] = React.useState<CompanyWorkerType>(
		workerTypeSource?.workerTypes[0] ?? WorkerTypeEnum.unskilled,
	);
	const [workerRole, setWorkerRole] = React.useState<WorkingMiddleRole>(
		workerTypeSource?.roles[0] ?? RoleEnum.workingClass,
	);
	const [workerCompanyId, setWorkerCompanyId] = React.useState(workerTypeSource?.companies[0]?.id ?? '');
	const [assignmentCompanyId, setAssignmentCompanyId] = React.useState(workerAssignmentSource?.companies[0]?.id ?? '');
	const [assignmentWorkerIds, setAssignmentWorkerIds] = React.useState<number[]>([]);
	const [selectionWorkerIds, setSelectionWorkerIds] = React.useState<number[]>([]);
	const [error, setError] = React.useState<string | null>(null);
	const policyChoice = policyOptions.find(item => item.policy === policy) ?? policyOptions[0];
	const selectedValue = policyChoice?.values.includes(value) ? value : policyChoice?.values[0];
	const selectedCardForDecision = cardSource?.cards.find(card => card.id === cardId) ?? cardSource?.cards[0];
	const selectedBusinessDeal = selectedCardForDecision?.businessDeal;
	const cardDealStorageGoods = cardDealSplit.storageFood + cardDealSplit.storageLuxury;
	const cardDealTariff =
		selectedBusinessDeal && cardDealStorageGoods
			? game.data.board.policies.foreignTrade === 0
				? selectedBusinessDeal.tariffs[0]
				: game.data.board.policies.foreignTrade === 1
					? selectedBusinessDeal.tariffs[1]
					: 0
			: 0;
	const cardDealFoodTotal = cardDealSplit.storageFood + cardDealSplit.freeTradeZoneFood;
	const cardDealLuxuryTotal = cardDealSplit.storageLuxury + cardDealSplit.freeTradeZoneLuxury;
	const canResolveSelectedCard =
		!!selectedCardForDecision &&
		(!selectedBusinessDeal ||
			(cardDealFoodTotal <= selectedBusinessDeal.food &&
				cardDealLuxuryTotal <= selectedBusinessDeal.luxury &&
				cardDealFoodTotal + cardDealLuxuryTotal > 0));
	const resourceCombinationSignature = resourceCombinationSource
		? `${resourceCombinationSource.resources.join('|')}:${resourceCombinationSource.total}:${resourceCombinationSource.minimumEach}`
		: '';
	const resourceSourceSplitSignature = resourceSourceSplitSource
		? `${resourceSourceSplitSource.resource}:${resourceSourceSplitSource.max}:${resourceSourceSplitSource.sources.map(source => `${source.id}:${source.available}`).join('|')}`
		: '';
	const resourceTargetSplitSignature = resourceTargetSplitSource
		? `${resourceTargetSplitSource.resource}:${resourceTargetSplitSource.max}:${resourceTargetSplitSource.targets.map(target => target.id).join('|')}`
		: '';
	const moneyTargetSelectionSignature = moneyTargetSelectionSource
		? `${moneyTargetSelectionSource.amount}:${moneyTargetSelectionSource.targetCount}:${moneyTargetSelectionSource.targets.map(target => target.id).join('|')}`
		: '';
	const voteTargetSplitSignature = voteTargetSplitSource
		? `${voteTargetSplitSource.total}:${voteTargetSplitSource.targets.map(target => `${target.id}:${target.available}`).join('|')}`
		: '';
	const setCardDealAmount = (key: keyof typeof cardDealSplit, max: number, raw: number) => {
		setCardDealSplit(current => ({ ...current, [key]: Math.min(Math.max(0, Math.floor(raw || 0)), max) }));
	};
	const setCombinationAmount = (resourceName: Resource, raw: number) => {
		setCombinationAmounts(current => ({
			...current,
			[resourceName]: Math.max(0, Math.floor(raw || 0)),
		}));
	};
	const setSourceSplitAmount = (source: RoleName, raw: number) => {
		setSourceSplitAmounts(current => ({
			...current,
			[source]: Math.max(0, Math.floor(raw || 0)),
		}));
	};
	const setTargetSplitAmount = (target: PlayerClassRole, raw: number) => {
		setTargetSplitAmounts(current => ({
			...current,
			[target]: Math.max(0, Math.floor(raw || 0)),
		}));
	};
	const setVoteSplitAmount = (target: PlayerClassRole, raw: number) => {
		setVoteSplitAmounts(current => ({
			...current,
			[target]: Math.max(0, Math.floor(raw || 0)),
		}));
	};
	const toggleMoneySelectionTarget = (target: PlayerClassRole) => {
		if (!moneyTargetSelectionSource) return;
		setMoneySelectionTargets(current => {
			if (current.includes(target)) return current.filter(item => item !== target);
			if (current.length >= moneyTargetSelectionSource.targetCount) return [...current.slice(1), target];
			return [...current, target];
		});
	};

	React.useEffect(() => {
		const next = policyOptions[0];
		if (!next) return;
		if (!policyOptions.some(item => item.policy === policy)) setPolicy(next.policy);
		const active = policyOptions.find(item => item.policy === policy) ?? next;
		if (!active.values.includes(value)) setValue(active.values[0]);
	}, [policyOptions, policy, value]);

	React.useEffect(() => {
		if (!choiceSource || choiceSource.options[optionIndex]) return;
		setOptionIndex(0);
	}, [choiceSource, optionIndex]);

	React.useEffect(() => {
		if (!choiceSource?.cards?.length) return;
		if (!choiceSource.cards.some(card => card.id === choiceCardId)) setChoiceCardId(choiceSource.cards[0].id);
	}, [choiceSource, choiceCardId]);

	React.useEffect(() => {
		if (!cardSource?.cards.length) return;
		if (!cardSource.cards.some(card => card.id === cardId)) setCardId(cardSource.cards[0].id);
	}, [cardSource, cardId]);

	React.useEffect(() => {
		if (!selectedBusinessDeal) {
			setCardDealSplit({ storageFood: 0, storageLuxury: 0, freeTradeZoneFood: 0, freeTradeZoneLuxury: 0 });
			return;
		}
		setCardDealSplit({
			storageFood: selectedBusinessDeal.food,
			storageLuxury: selectedBusinessDeal.luxury,
			freeTradeZoneFood: 0,
			freeTradeZoneLuxury: 0,
		});
	}, [selectedCardForDecision?.id, selectedBusinessDeal?.food, selectedBusinessDeal?.luxury]);

	React.useEffect(() => {
		if (!eventSource?.events.length) return;
		if (!eventSource.events.some(event => event.id === eventCardId)) setEventCardId(eventSource.events[0].id);
	}, [eventSource, eventCardId]);

	React.useEffect(() => {
		if (!immediateVoteSource?.proposals.length) return;
		if (!immediateVoteSource.proposals.some(proposal => proposal.policy === immediatePolicy)) {
			setImmediatePolicy(immediateVoteSource.proposals[0].policy);
		}
	}, [immediateVoteSource, immediatePolicy]);

	React.useEffect(() => {
		if (!targetRoleSource?.roles.length) return;
		if (!targetRoleSource.roles.includes(targetRole)) setTargetRole(targetRoleSource.roles[0]);
	}, [targetRoleSource, targetRole]);

	React.useEffect(() => {
		if (!resourceCombinationSource) return;
		setCombinationAmounts(current =>
			resourceCombinationAmountsValid(resourceCombinationSource, current)
				? current
				: defaultResourceCombinationAmounts(resourceCombinationSource),
		);
	}, [resourceCombinationSignature, resourceCombinationSource]);

	React.useEffect(() => {
		if (!resourceSourceSplitSource) return;
		setSourceSplitAmounts(current =>
			resourceSourceSplitAmountsValid(resourceSourceSplitSource, current)
				? current
				: defaultResourceSourceSplitAmounts(resourceSourceSplitSource),
		);
	}, [resourceSourceSplitSignature, resourceSourceSplitSource]);

	React.useEffect(() => {
		if (!resourceTargetSplitSource) return;
		setTargetSplitAmounts(current =>
			resourceTargetSplitAmountsInitialized(resourceTargetSplitSource, current) &&
			resourceTargetSplitAmountsValid(resourceTargetSplitSource, current)
				? current
				: defaultResourceTargetSplitAmounts(resourceTargetSplitSource),
		);
	}, [resourceTargetSplitSignature, resourceTargetSplitSource]);

	React.useEffect(() => {
		if (!moneyTargetSelectionSource) return;
		setMoneySelectionTargets(current =>
			moneyTargetSelectionValid(moneyTargetSelectionSource, current)
				? current
				: defaultMoneySelectionTargets(moneyTargetSelectionSource),
		);
	}, [moneyTargetSelectionSignature, moneyTargetSelectionSource]);

	React.useEffect(() => {
		if (!voteTargetSplitSource) return;
		setVoteSplitAmounts(current =>
			voteTargetSplitAmountsValid(voteTargetSplitSource, current)
				? current
				: defaultVoteTargetSplitAmounts(voteTargetSplitSource),
		);
	}, [voteTargetSplitSignature, voteTargetSplitSource]);

	React.useEffect(() => {
		if (!storageResourceSource?.resources.length) return;
		if (!storageResourceSource.resources.includes(storageResource)) {
			setStorageResource(storageResourceSource.resources[0]);
		}
	}, [storageResourceSource, storageResource]);

	React.useEffect(() => {
		if (!companySource?.companies.length) return;
		if (!companySource.companies.some(company => company.id === companyId)) {
			setCompanyId(companySource.companies[0].id);
		}
	}, [companySource, companyId]);

	React.useEffect(() => {
		if (!workerTypeSource) return;
		if (!workerTypeSource.workerTypes.includes(workerType)) setWorkerType(workerTypeSource.workerTypes[0]);
		if (!workerTypeSource.roles.includes(workerRole)) setWorkerRole(workerTypeSource.roles[0]);
		if (
			workerTypeSource.requiresCompany &&
			!workerTypeSource.companies.some(company => company.id === workerCompanyId)
		) {
			setWorkerCompanyId(workerTypeSource.companies[0]?.id ?? '');
		}
	}, [workerTypeSource, workerType, workerRole, workerCompanyId]);

	React.useEffect(() => {
		if (!workerAssignmentSource) return;
		if (!workerAssignmentSource.companies.some(company => company.id === assignmentCompanyId)) {
			setAssignmentCompanyId(workerAssignmentSource.companies[0]?.id ?? '');
		}
		setAssignmentWorkerIds(ids =>
			stableNumberList(
				ids,
				ids
					.filter(id => workerAssignmentSource.workers.some(worker => worker.id === id))
					.slice(0, workerAssignmentSource.max),
			),
		);
	}, [workerAssignmentSource, assignmentCompanyId]);

	React.useEffect(() => {
		if (!workerSelectionSource) return;
		setSelectionWorkerIds(ids =>
			stableNumberList(
				ids,
				ids
					.filter(id => workerSelectionSource.workers.some(worker => worker.id === id))
					.slice(0, workerSelectionSource.max),
			),
		);
	}, [workerSelectionSource]);

	if (
		!policySource &&
		!choiceSource &&
		!cardSource &&
		!eventSource &&
		!immediateVoteSource &&
		!costSource &&
		!targetRoleSource &&
		!resourceSource &&
		!resourceCombinationSource &&
		!resourceSourceSplitSource &&
		!resourceTargetSplitSource &&
		!moneyTargetSelectionSource &&
		!voteTargetSplitSource &&
		!storageResourceSource &&
		!companySource &&
		!workerTypeSource &&
		!workerAssignmentSource &&
		!workerSelectionSource
	) {
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<small>Manual table input still needed.</small>
			</CardDecisionRoot>
		);
	}

	if (choiceSource) {
		const selectedOption = choiceSource.options[optionIndex] ?? '';
		const needsChoiceCard = !!choiceSource.cards?.length && isExportReplacementOption(selectedOption);
		const selectedChoiceCard = choiceSource.cards?.find(card => card.id === choiceCardId) ?? choiceSource.cards?.[0];
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve choice effect</strong>
				<CardDecisionRow data-mode='choice'>
					<select value={optionIndex} onChange={event => setOptionIndex(Number(event.target.value))}>
						{choiceSource.options.map((option, index) => (
							<option key={`${index}:${option}`} value={index}>
								{option}
							</option>
						))}
					</select>
					{needsChoiceCard ? (
						<select value={selectedChoiceCard?.id ?? ''} onChange={event => setChoiceCardId(event.target.value)}>
							{choiceSource.cards?.map(card => (
								<option key={card.id} value={card.id}>
									{card.label}
								</option>
							))}
						</select>
					) : null}
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={needsChoiceCard && !selectedChoiceCard}
						onClick={() => {
							try {
								if (needsChoiceCard && !selectedChoiceCard) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'choice',
										optionIndex,
										cardId: needsChoiceCard ? selectedChoiceCard?.id : undefined,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (cardSource) {
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve card</strong>
				<CardDecisionRow>
					<select value={selectedCardForDecision?.id ?? ''} onChange={event => setCardId(event.target.value)}>
						{cardSource.cards.map(card => (
							<option key={card.id} value={card.id}>
								{card.label}
							</option>
						))}
					</select>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!canResolveSelectedCard}
						onClick={() => {
							try {
								if (!canResolveSelectedCard) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'card',
										cardId: selectedCardForDecision.id,
										storage: selectedBusinessDeal
											? { food: cardDealSplit.storageFood, luxury: cardDealSplit.storageLuxury }
											: undefined,
										freeTradeZone: selectedBusinessDeal
											? {
													food: cardDealSplit.freeTradeZoneFood,
													luxury: cardDealSplit.freeTradeZoneLuxury,
												}
											: undefined,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{selectedBusinessDeal ? (
					<DealSplitGrid>
						<small>
							Cost {selectedBusinessDeal.cost} + tariff {cardDealTariff}
						</small>
						<DealSplitRow>
							<span>Food {selectedBusinessDeal.food}</span>
							<input
								type='number'
								min={0}
								max={selectedBusinessDeal.food}
								value={cardDealSplit.storageFood}
								onChange={event =>
									setCardDealAmount('storageFood', selectedBusinessDeal.food, Number(event.target.value))
								}
							/>
							<input
								type='number'
								min={0}
								max={selectedBusinessDeal.food}
								value={cardDealSplit.freeTradeZoneFood}
								onChange={event =>
									setCardDealAmount('freeTradeZoneFood', selectedBusinessDeal.food, Number(event.target.value))
								}
							/>
						</DealSplitRow>
						<DealSplitRow>
							<span>Luxury {selectedBusinessDeal.luxury}</span>
							<input
								type='number'
								min={0}
								max={selectedBusinessDeal.luxury}
								value={cardDealSplit.storageLuxury}
								onChange={event =>
									setCardDealAmount('storageLuxury', selectedBusinessDeal.luxury, Number(event.target.value))
								}
							/>
							<input
								type='number'
								min={0}
								max={selectedBusinessDeal.luxury}
								value={cardDealSplit.freeTradeZoneLuxury}
								onChange={event =>
									setCardDealAmount('freeTradeZoneLuxury', selectedBusinessDeal.luxury, Number(event.target.value))
								}
							/>
						</DealSplitRow>
						<DealSplitLegend>
							<span>Storage</span>
							<span>FTZ</span>
						</DealSplitLegend>
					</DealSplitGrid>
				) : null}
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (eventSource) {
		const selectedEvent = eventSource.events.find(event => event.id === eventCardId) ?? eventSource.events[0];
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve event</strong>
				<CardDecisionRow>
					<select value={selectedEvent?.id ?? ''} onChange={event => setEventCardId(event.target.value)}>
						{eventSource.events.map(event => (
							<option key={event.id} value={event.id}>
								{event.label}
							</option>
						))}
					</select>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!selectedEvent}
						onClick={() => {
							try {
								if (!selectedEvent) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'event',
										cardId: selectedEvent.id,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (immediateVoteSource) {
		const selectedProposal =
			immediateVoteSource.proposals.find(proposal => proposal.policy === immediatePolicy) ??
			immediateVoteSource.proposals[0];
		const policyKey = selectedProposal?.policy ?? '';
		const togglePreference = (roleName: RoleName) => {
			if (!selectedProposal) return;
			setImmediatePreferences(current => ({
				...current,
				[policyKey]: {
					...current[policyKey],
					[roleName]: !(current[policyKey]?.[roleName] ?? selectedProposal.proposer === roleName),
				},
			}));
		};
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Immediate vote</strong>
				<CardDecisionRow data-mode='choice'>
					<select
						value={selectedProposal?.policy ?? ''}
						onChange={event => setImmediatePolicy(event.target.value as PolicyName)}
					>
						{immediateVoteSource.proposals.map(proposal => (
							<option key={proposal.policy} value={proposal.policy}>
								{proposal.label}
							</option>
						))}
					</select>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!selectedProposal}
						onClick={() => {
							try {
								if (!selectedProposal) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'immediate-vote',
										policy: selectedProposal.policy,
										preferences: Object.fromEntries(
											game.activeRoleNames.map(roleName => [
												roleName,
												immediatePreferences[policyKey]?.[roleName] ?? selectedProposal.proposer === roleName,
											]),
										),
										influence: immediateInfluence[policyKey] ?? {},
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{selectedProposal ? (
					<ElectionCard>
						<strong>
							{selectedProposal.label} by {roleLabels[selectedProposal.proposer]}
						</strong>
						{game.activeRoleNames.map(roleName => (
							<ElectionVote key={roleName}>
								<label>
									<input
										type='checkbox'
										checked={immediatePreferences[policyKey]?.[roleName] ?? selectedProposal.proposer === roleName}
										onChange={() => togglePreference(roleName)}
									/>
									{roleLabels[roleName]}
								</label>
								<input
									type='number'
									min={0}
									value={immediateInfluence[policyKey]?.[roleName] ?? 0}
									onChange={event =>
										setImmediateInfluence(current => ({
											...current,
											[policyKey]: { ...current[policyKey], [roleName]: Number(event.target.value) },
										}))
									}
								/>
							</ElectionVote>
						))}
					</ElectionCard>
				) : null}
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (costSource) {
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Apply company cost</strong>
				<CardDecisionRow>
					<span>
						{costSource.label} {costSource.cost}
					</span>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						onClick={() => {
							try {
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'cost',
										cost: costSource.cost,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (targetRoleSource) {
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve target class</strong>
				<CardDecisionRow>
					<select value={targetRole} onChange={event => setTargetRole(event.target.value as PlayerClassRole)}>
						{targetRoleSource.roles.map(role => (
							<option key={role} value={role}>
								{roleLabels[role]}
							</option>
						))}
					</select>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!targetRoleSource.roles.includes(targetRole)}
						onClick={() => {
							try {
								if (!targetRoleSource.roles.includes(targetRole)) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'target-role',
										role: targetRole,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (resourceCombinationSource) {
		const amounts = normalizedResourceCombinationAmounts(resourceCombinationSource, combinationAmounts);
		const total = resourceCombinationAmountTotal(amounts);
		const canApply = resourceCombinationAmountsValid(resourceCombinationSource, amounts);
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve resource mix</strong>
				<DealSplitGrid>
					<small>
						Total {total}/{resourceCombinationSource.total}
						{resourceCombinationSource.minimumEach ? ` · min ${resourceCombinationSource.minimumEach} each` : ''}
					</small>
					{resourceCombinationSource.resources.map(resourceName => (
						<ResourceMixRow key={resourceName}>
							<span>{resourceLabels[resourceName]}</span>
							<input
								type='number'
								min={resourceCombinationSource.minimumEach}
								max={resourceCombinationSource.total}
								value={amounts[resourceName] ?? 0}
								onChange={event => setCombinationAmount(resourceName, Number(event.target.value))}
							/>
						</ResourceMixRow>
					))}
				</DealSplitGrid>
				<CardDecisionRow data-mode='choice'>
					<small>{canApply ? 'Ready' : 'Amounts must match the required total.'}</small>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!canApply}
						onClick={() => {
							try {
								if (!canApply) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'resource-combination',
										amounts,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (resourceSourceSplitSource) {
		const amounts = normalizedResourceSourceSplitAmounts(resourceSourceSplitSource, sourceSplitAmounts);
		const total = resourceSourceSplitAmountTotal(amounts);
		const canApply = resourceSourceSplitAmountsValid(resourceSourceSplitSource, amounts);
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve purchase sources</strong>
				<DealSplitGrid>
					<small>
						{resourceLabels[resourceSourceSplitSource.resource]} {total}/{resourceSourceSplitSource.max}
					</small>
					{resourceSourceSplitSource.sources.map(source => (
						<ResourceMixRow key={source.id}>
							<span>
								{source.label} ({source.available})
							</span>
							<input
								type='number'
								min={0}
								max={Math.min(source.available, resourceSourceSplitSource.max)}
								value={amounts[source.id] ?? 0}
								onChange={event => setSourceSplitAmount(source.id, Number(event.target.value))}
							/>
						</ResourceMixRow>
					))}
				</DealSplitGrid>
				<CardDecisionRow data-mode='choice'>
					<small>{canApply ? 'Ready' : 'Choose 1 or more without exceeding the cap.'}</small>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!canApply}
						onClick={() => {
							try {
								if (!canApply) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'resource-source-split',
										amounts,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (resourceTargetSplitSource) {
		const amounts = normalizedResourceTargetSplitAmounts(resourceTargetSplitSource, targetSplitAmounts);
		const total = resourceTargetSplitAmountTotal(amounts);
		const canApply = resourceTargetSplitAmountsValid(resourceTargetSplitSource, amounts);
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve resource split</strong>
				<DealSplitGrid>
					<small>
						{resourceLabels[resourceTargetSplitSource.resource]} {total}/{resourceTargetSplitSource.max}
					</small>
					{resourceTargetSplitSource.targets.map(target => (
						<ResourceMixRow key={target.id}>
							<span>{target.label}</span>
							<input
								type='number'
								min={0}
								max={resourceTargetSplitSource.max}
								value={amounts[target.id] ?? 0}
								onChange={event => setTargetSplitAmount(target.id, Number(event.target.value))}
							/>
						</ResourceMixRow>
					))}
				</DealSplitGrid>
				<CardDecisionRow data-mode='choice'>
					<small>{canApply ? 'Ready' : 'Do not exceed the available amount.'}</small>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!canApply}
						onClick={() => {
							try {
								if (!canApply) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'resource-target-split',
										resource: resourceTargetSplitSource.resource,
										amounts,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (moneyTargetSelectionSource) {
		const selectedTargets = normalizedMoneySelectionTargets(moneyTargetSelectionSource, moneySelectionTargets);
		const canApply = moneyTargetSelectionValid(moneyTargetSelectionSource, selectedTargets);
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve money targets</strong>
				<DealSplitGrid>
					<small>
						{selectedTargets.length}/{moneyTargetSelectionSource.targetCount} classes -{' '}
						{moneyTargetSelectionSource.amount} money each
					</small>
					{moneyTargetSelectionSource.targets.map(target => (
						<ResourceMixRow key={target.id}>
							<label>
								<input
									type='checkbox'
									checked={selectedTargets.includes(target.id)}
									onChange={() => toggleMoneySelectionTarget(target.id)}
								/>
								{target.label}
							</label>
						</ResourceMixRow>
					))}
				</DealSplitGrid>
				<CardDecisionRow data-mode='choice'>
					<small>{canApply ? 'Ready' : 'Choose the required number of classes.'}</small>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!canApply}
						onClick={() => {
							try {
								if (!canApply) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'money-target-selection',
										targets: selectedTargets,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (voteTargetSplitSource) {
		const amounts = normalizedVoteTargetSplitAmounts(voteTargetSplitSource, voteSplitAmounts);
		const total = voteTargetSplitAmountTotal(amounts);
		const canApply = voteTargetSplitAmountsValid(voteTargetSplitSource, amounts);
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve voting cubes</strong>
				<DealSplitGrid>
					<small>
						Cubes {total}/{voteTargetSplitSource.total}
					</small>
					{voteTargetSplitSource.targets.map(target => (
						<ResourceMixRow key={target.id}>
							<span>
								{target.label} ({target.available})
							</span>
							<input
								type='number'
								min={0}
								max={Math.min(target.available, voteTargetSplitSource.total)}
								value={amounts[target.id] ?? 0}
								onChange={event => setVoteSplitAmount(target.id, Number(event.target.value))}
							/>
						</ResourceMixRow>
					))}
				</DealSplitGrid>
				<CardDecisionRow data-mode='choice'>
					<small>{canApply ? 'Ready' : 'Cubes must match the required total.'}</small>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!canApply}
						onClick={() => {
							try {
								if (!canApply) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'vote-target-split',
										amounts,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (resourceSource) {
		const selectedResource = resourceSource.resources.includes(resource) ? resource : resourceSource.resources[0];
		const sourceOptions = resourceSourceOptions(game, role, resourceSource.effect, selectedResource);
		const selectedSource = resourceSource.requiresSource
			? (sourceOptions.find(option => option.id === resourceSourceId) ?? sourceOptions[0])
			: null;
		const max = resourceAmountMax(game, role, resourceSource.effect, selectedResource, selectedSource?.id);
		const min = resourceSource.canChooseZero ? 0 : 1;
		const amount = Math.min(Math.max(min, Math.floor(resourceAmount || min)), max);
		const canApply = amount >= min && (!resourceSource.requiresSource || !!selectedSource);
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve resource</strong>
				<CardDecisionRow>
					<select value={selectedResource} onChange={event => setResource(event.target.value as Resource)}>
						{resourceSource.resources.map(item => (
							<option key={item} value={item}>
								{resourceLabels[item]}
							</option>
						))}
					</select>
					<input
						type='number'
						min={min}
						max={max}
						value={amount}
						onChange={event => setResourceAmount(Number(event.target.value))}
					/>
					{resourceSource.requiresSource ? (
						<select value={selectedSource?.id ?? ''} onChange={event => setResourceSourceId(event.target.value)}>
							{sourceOptions.map(option => (
								<option key={option.id} value={option.id}>
									{option.label}
								</option>
							))}
						</select>
					) : null}
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!canApply}
						onClick={() => {
							try {
								if (!canApply) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'resource',
										resource: selectedResource,
										amount,
										source: selectedSource?.id,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? (
					<small>{error}</small>
				) : resourceSource.requiresSource && !sourceOptions.length ? (
					<small>No source.</small>
				) : null}
			</CardDecisionRoot>
		);
	}

	if (storageResourceSource) {
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Build storage</strong>
				<CardDecisionRow>
					<select
						value={storageResource}
						onChange={event => setStorageResource(event.target.value as TradeableResource)}
					>
						{storageResourceSource.resources.map(resource => (
							<option key={resource} value={resource}>
								{resourceLabels[resource]}
							</option>
						))}
					</select>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!storageResourceSource.resources.includes(storageResource)}
						onClick={() => {
							try {
								if (!storageResourceSource.resources.includes(storageResource)) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'storage-resource',
										resource: storageResource,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (companySource) {
		const selectedCompany = companySource.companies.find(company => company.id === companyId);
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Resolve company</strong>
				<CardDecisionRow>
					<select value={companyId} onChange={event => setCompanyId(event.target.value)}>
						{companySource.companies.map(company => (
							<option key={company.id} value={company.id}>
								{company.label}
							</option>
						))}
					</select>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!selectedCompany}
						onClick={() => {
							try {
								if (!selectedCompany) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'company',
										companyId: selectedCompany.id,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? <small>{error}</small> : companySource.companies.length ? null : <small>No valid company.</small>}
			</CardDecisionRoot>
		);
	}

	if (workerTypeSource) {
		const selectedCompany = workerTypeSource.companies.find(company => company.id === workerCompanyId);
		const canApply =
			workerTypeSource.workerTypes.includes(workerType) &&
			workerTypeSource.roles.includes(workerRole) &&
			(!workerTypeSource.requiresCompany || !!selectedCompany);
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Choose worker</strong>
				<CardDecisionRow>
					<select value={workerType} onChange={event => setWorkerType(event.target.value as CompanyWorkerType)}>
						{workerTypeSource.workerTypes.map(type => (
							<option key={type} value={type}>
								{workerTypeLabel(type)}
							</option>
						))}
					</select>
					{workerTypeSource.roles.length > 1 ? (
						<select value={workerRole} onChange={event => setWorkerRole(event.target.value as WorkingMiddleRole)}>
							{workerTypeSource.roles.map(item => (
								<option key={item} value={item}>
									{roleLabels[item]}
								</option>
							))}
						</select>
					) : null}
					{workerTypeSource.requiresCompany ? (
						<select value={workerCompanyId} onChange={event => setWorkerCompanyId(event.target.value)}>
							{workerTypeSource.companies.map(company => (
								<option key={company.id} value={company.id}>
									{company.label}
								</option>
							))}
						</select>
					) : null}
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!canApply}
						onClick={() => {
							try {
								if (!canApply) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'worker-type',
										workerType,
										role: workerRole,
										companyId: selectedCompany?.id,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply
					</button>
				</CardDecisionRow>
				{error ? (
					<small>{error}</small>
				) : workerTypeSource.requiresCompany && !workerTypeSource.companies.length ? (
					<small>No company slot.</small>
				) : null}
			</CardDecisionRoot>
		);
	}

	if (workerAssignmentSource) {
		const selectedCompany = workerAssignmentSource.companies.find(company => company.id === assignmentCompanyId);
		const toggleWorker = (workerId: number) => {
			setAssignmentWorkerIds(ids =>
				ids.includes(workerId)
					? ids.filter(id => id !== workerId)
					: [...ids, workerId].slice(0, workerAssignmentSource.max),
			);
		};
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Assign card workers</strong>
				<CardDecisionRow>
					<select value={assignmentCompanyId} onChange={event => setAssignmentCompanyId(event.target.value)}>
						{workerAssignmentSource.companies.map(company => (
							<option key={company.id} value={company.id}>
								{company.label}
							</option>
						))}
					</select>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!selectedCompany || !assignmentWorkerIds.length}
						onClick={() => {
							try {
								if (!selectedCompany || !assignmentWorkerIds.length) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'worker-assignment',
										assignments: assignmentWorkerIds.map(workerId => ({
											target: 'company',
											workerId,
											companyId: selectedCompany.id,
										})),
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Assign {assignmentWorkerIds.length || ''}
					</button>
				</CardDecisionRow>
				<WorkerPicker>
					{workerAssignmentSource.workers.map(worker => (
						<button
							key={worker.id}
							type='button'
							data-selected={assignmentWorkerIds.includes(worker.id)}
							onClick={() => toggleWorker(worker.id)}
						>
							{workerLabel(worker)} #{worker.id}
						</button>
					))}
				</WorkerPicker>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	if (workerSelectionSource) {
		const toggleWorker = (workerId: number) => {
			setSelectionWorkerIds(ids =>
				ids.includes(workerId)
					? ids.filter(id => id !== workerId)
					: [...ids, workerId].slice(0, workerSelectionSource.max),
			);
		};
		return (
			<CardDecisionRoot data-testid='card-effect-decision'>
				<strong>Select workers</strong>
				<CardDecisionRow>
					<button
						type='button'
						data-testid='card-effect-decision:apply'
						disabled={!selectionWorkerIds.length}
						onClick={() => {
							try {
								if (!selectionWorkerIds.length) return;
								controller.resolveCardEffect(
									playId,
									effectIndex,
									{
										type: 'worker-selection',
										workerIds: selectionWorkerIds,
									},
									sourceGroupId,
								);
								setError(null);
							} catch (e) {
								setError(e instanceof Error ? e.message : String(e));
							}
						}}
					>
						Apply {selectionWorkerIds.length || ''}
					</button>
				</CardDecisionRow>
				<WorkerPicker>
					{workerSelectionSource.workers.map(worker => (
						<button
							key={worker.id}
							type='button'
							data-selected={selectionWorkerIds.includes(worker.id)}
							onClick={() => toggleWorker(worker.id)}
						>
							{workerLabel(worker)} #{worker.id}
						</button>
					))}
				</WorkerPicker>
				{error ? <small>{error}</small> : null}
			</CardDecisionRoot>
		);
	}

	const togglePolicyPreference = (roleName: RoleName) => {
		setPolicyPreferences(current => ({
			...current,
			[roleName]: !(current[roleName] ?? roleName === role),
		}));
	};
	const policyImmediateVoteSpend = () =>
		Object.fromEntries(
			game.activeRoleNames.map(roleName => [
				roleName,
				Math.min(Math.max(0, policyInfluence[roleName] ?? 0), votingInfluenceAvailable(game, roleName)),
			]),
		);

	return (
		<CardDecisionRoot data-testid='card-effect-decision'>
			<strong>Resolve policy effect</strong>
			{policySource?.chosenBy ? <small>{roleLabels[policySource.chosenBy]} chooses the bill.</small> : null}
			<CardDecisionRow>
				<select
					value={policyChoice?.policy ?? ''}
					disabled={policyOptions.length < 2}
					onChange={event => {
						const nextPolicy = event.target.value as PolicyName;
						const nextChoice = policyOptions.find(item => item.policy === nextPolicy);
						setPolicy(nextPolicy);
						if (nextChoice?.values[0] != null) setValue(nextChoice.values[0]);
					}}
				>
					{policyOptions.map(item => (
						<option key={item.policy} value={item.policy}>
							{policyLabels[item.policy]}
						</option>
					))}
				</select>
				<select
					value={selectedValue ?? ''}
					disabled={!policyChoice}
					onChange={event => setValue(Number(event.target.value) as PolicyValue)}
				>
					{(policyChoice?.values ?? []).map(item => (
						<option key={item} value={item}>
							{'ABC'[item]}
						</option>
					))}
				</select>
				<button
					type='button'
					data-testid='card-effect-decision:apply'
					disabled={!policyChoice || selectedValue == null}
					onClick={() => {
						try {
							if (!policyChoice || selectedValue == null) return;
							controller.resolveCardEffect(
								playId,
								effectIndex,
								{
									type: 'policy',
									policy: policyChoice.policy,
									value: selectedValue,
									immediateVote: usePolicyImmediateVote,
									preferences: usePolicyImmediateVote
										? Object.fromEntries(
												game.activeRoleNames.map(roleName => [
													roleName,
													policyPreferences[roleName] ?? roleName === role,
												]),
											)
										: undefined,
									influence: usePolicyImmediateVote ? policyImmediateVoteSpend() : undefined,
								},
								sourceGroupId,
							);
							setError(null);
						} catch (e) {
							setError(e instanceof Error ? e.message : String(e));
						}
					}}
				>
					Apply
				</button>
			</CardDecisionRow>
			{policyCanImmediateVote ? (
				<ButtonRow>
					<label>
						<input
							type='checkbox'
							checked={usePolicyImmediateVote}
							disabled={policyImmediateVoteInfluence <= 0}
							onChange={event => setPolicyImmediateVote(event.target.checked)}
						/>
						Immediate Vote {policyImmediateVoteInfluence}
					</label>
				</ButtonRow>
			) : null}
			{usePolicyImmediateVote && policyChoice && selectedValue != null ? (
				<ElectionCard>
					<strong>
						{policyLabels[policyChoice.policy]} {'->'} {'ABC'[selectedValue]}
					</strong>
					{game.activeRoleNames.map(roleName => {
						const maxInfluence = votingInfluenceAvailable(game, roleName);
						const amount = Math.min(Math.max(0, policyInfluence[roleName] ?? 0), maxInfluence);
						return (
							<ElectionVote key={roleName}>
								<label>
									<input
										type='checkbox'
										checked={policyPreferences[roleName] ?? roleName === role}
										onChange={() => togglePolicyPreference(roleName)}
									/>
									{roleLabels[roleName]}
								</label>
								<input
									type='number'
									min={0}
									max={maxInfluence}
									value={amount}
									onChange={event =>
										setPolicyInfluence(current => ({ ...current, [roleName]: Number(event.target.value) }))
									}
								/>
							</ElectionVote>
						);
					})}
				</ElectionCard>
			) : null}
			{error ? <small>{error}</small> : policyOptions.length ? null : <small>No legal policy move.</small>}
		</CardDecisionRoot>
	);
};

function cardPlayId(payload: unknown) {
	if (!payload || typeof payload !== 'object') return null;
	const playId = (payload as { playId?: unknown }).playId;
	return typeof playId === 'string' ? playId : null;
}

function cardEffectGroupId(payload: unknown) {
	if (!payload || typeof payload !== 'object') return null;
	const item = payload as { effectGroupId?: unknown; playId?: unknown };
	if (typeof item.effectGroupId === 'string') return item.effectGroupId;
	if (typeof item.playId === 'string') return item.playId;
	return null;
}

function cardEffectResults(payload: unknown): CardEffectResultPayload[] {
	const effects = (payload as { effects?: unknown[] } | undefined)?.effects;
	if (!Array.isArray(effects)) return [];
	return effects.filter(isCardEffectResult);
}

function isCardEffectResult(effect: unknown): effect is CardEffectResultPayload {
	if (!effect || typeof effect !== 'object') return false;
	const item = effect as Record<string, unknown>;
	return typeof item.type === 'string' && typeof item.amount === 'number' && typeof item.applied === 'boolean';
}

function isCardEffectStartAction(type: string) {
	return type.endsWith(':playCard') || type === 'state:eventAction';
}

function isCardEffectAction(type: string) {
	return isCardEffectStartAction(type) || type.endsWith(':resolveCardEffect');
}

function latestPendingCardEffectSource(actionLog: LoggedAction[], role: RoleName) {
	for (const action of actionLog.toReversed()) {
		if (action.role !== role) continue;
		if (!isCardEffectAction(action.type)) continue;
		const effects = cardEffectResults(action.payload);
		const playId = cardPlayId(action.payload);
		const groupId = cardEffectGroupId(action.payload);
		if (!effects.length || !playId || !groupId) continue;
		const resolvedIndexes = resolvedCardEffectIndexes(actionLog, groupId, playId);
		const pendingIndexes = effects
			.map((effect, index) => ({ effect, index }))
			.filter(({ effect, index }) => !resolvedIndexes.has(index) && effectNeedsInput(effect))
			.map(({ index }) => index);
		if (pendingIndexes.length) return { action, effects, playId, groupId, resolvedIndexes, pendingIndexes };
	}
	return null;
}

function resolvedCardEffectIndexes(
	actionLog: Array<{ type: string; payload?: unknown }>,
	groupId: string,
	playId: string,
) {
	const resolved = new Set<number>();
	for (const action of actionLog) {
		if (!action.type.endsWith(':resolveCardEffect')) continue;
		const payload = action.payload as { playId?: unknown; sourceGroupId?: unknown; effectIndex?: unknown } | undefined;
		const sourceGroupId = typeof payload?.sourceGroupId === 'string' ? payload.sourceGroupId : null;
		const sameSource =
			sourceGroupId === groupId || (!sourceGroupId && payload?.playId === playId && groupId === playId);
		if (!sameSource || typeof payload?.effectIndex !== 'number') continue;
		const effects = cardEffectResults(action.payload);
		if (effects.some(effect => effect.applied || effectNeedsInput(effect))) resolved.add(payload.effectIndex);
	}
	return resolved;
}

function effectNeedsInput(effect: CardEffectResultPayload) {
	return !effect.applied && typeof effect.note === 'string' && effect.note.includes('needs table input');
}

function effectCanResolve(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	actionLog: LoggedAction[],
	sourceGroupId: string,
) {
	return (
		!!pendingPolicyEffect(effect) ||
		!!pendingChoiceEffect(effect, game) ||
		!!pendingCardEffect(effect, game, role) ||
		!!pendingEventEffect(effect, game) ||
		!!pendingImmediateVoteEffect(effect, game) ||
		!!pendingCostMoneyEffect(effect, game, actionLog, sourceGroupId) ||
		!!pendingTargetRoleEffect(effect, game) ||
		!!pendingResourceEffect(effect) ||
		!!pendingResourceCombinationEffect(effect, game, role) ||
		!!pendingResourceSourceSplitEffect(effect, game, role) ||
		!!pendingResourceTargetSplitEffect(effect, game) ||
		!!pendingMoneyTargetSelectionEffect(effect, game) ||
		!!pendingVoteTargetSplitEffect(effect, game) ||
		!!pendingStorageResourceEffect(effect) ||
		!!pendingCompanyEffect(effect, game, role) ||
		!!pendingWorkerTypeEffect(effect, game, role) ||
		!!pendingWorkerAssignmentEffect(effect, game) ||
		!!pendingWorkerSelectionEffect(effect, game)
	);
}

function pendingPolicyEffect(effect: CardEffectResultPayload): PendingPolicyEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'policy') return null;
	return {
		type: 'policy',
		action: typeof source.action === 'string' ? source.action : undefined,
		policy: isPolicyName(source.policy) ? source.policy : undefined,
		value: isPolicyValue(source.value) || typeof source.value === 'string' ? source.value : undefined,
		placement: typeof source.placement === 'string' ? source.placement : undefined,
		chosenBy: isPlayerClassRole(source.chosenBy) ? source.chosenBy : undefined,
		immediateVoteAllowed: typeof source.immediateVoteAllowed === 'boolean' ? source.immediateVoteAllowed : undefined,
	};
}

function pendingChoiceEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
): PendingChoiceEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'choice' || !Array.isArray(source.options)) return null;
	const options = source.options.filter(option => typeof option === 'string');
	const stateEffects = Array.isArray(source.stateEffects)
		? source.stateEffects.filter(isObjectRecord).map(stateEffect => ({
				type: typeof stateEffect.type === 'string' ? stateEffect.type : undefined,
				action: typeof stateEffect.action === 'string' ? stateEffect.action : undefined,
			}))
		: [];
	if (!options.length || isAmbiguousSingleOptionChoice(options, stateEffects)) return null;
	const cards = options.some(isExportReplacementOption)
		? game.data.board.revealedCards.foreignMarket.map(id => {
				const card = game.data.board.decks.foreignMarketDeck.getOriginalCard(id);
				return { id, label: card.name };
			})
		: undefined;
	return { type: 'choice', options, stateEffects, cards };
}

function pendingCardEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
): PendingCardEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'card') return null;
	if (source.action === 'search') {
		const owner = cardEffectCompanyOwner(role, source.deck);
		if (!owner) return null;
		const cards = game.data.roles[owner].data.companyDeck.ids.map(id => {
			const def = game.getCompanyDefinition(id);
			return { id, label: `${def.name} ${def.cost}` };
		});
		return cards.length ? { type: 'card', cards } : null;
	}
	if (source.action === 'play' && source.deck === 'business-deal-cards') {
		const cards = game.data.board.businessDealCards.map(id => {
			const card = game.data.board.decks.businessDealDeck.getOriginalCard(id);
			return {
				id,
				label: `${card.name} ${card.cost} / F${card.goods.food ?? 0} L${card.goods.luxury ?? 0}`,
				businessDeal: {
					food: card.goods.food ?? 0,
					luxury: card.goods.luxury ?? 0,
					cost: card.cost,
					tariffs: card.tariffs,
				},
			};
		});
		return cards.length ? { type: 'card', cards } : null;
	}
	if (source.action === 'discard' && source.deck === 'event-cards') {
		const cards = game.data.roles.state.data.eventCards.map(id => {
			const card = game.data.roles.state.data.eventDeck.getOriginalCard(id);
			return { id, label: card.name };
		});
		return cards.length ? { type: 'card', cards } : null;
	}
	return null;
}

function cardEffectCompanyOwner(role: RoleName, deck: unknown) {
	if (typeof deck === 'string' && deck.includes('middle-class-company')) return RoleEnum.middleClass;
	if (typeof deck === 'string' && (deck.includes('capitalist-class-company') || deck.includes('capitalist-company'))) {
		return RoleEnum.capitalist;
	}
	return role === RoleEnum.middleClass || role === RoleEnum.capitalist ? role : null;
}

function pendingEventEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
): PendingEventEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'event') return null;
	const eventIds =
		source.action === 'place' ? game.data.board.revealedCards.event : game.data.roles.state.data.eventCards;
	const events = eventIds.map(id => {
		const card = game.data.roles.state.data.eventDeck.getOriginalCard(id);
		return { id, label: card.name };
	});
	return events.length ? { type: 'event', events } : null;
}

function pendingImmediateVoteEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
): PendingImmediateVoteEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'vote' || source.action !== 'immediate-vote') return null;
	const proposals = Object.entries(game.data.board.policyProposals)
		.filter((entry): entry is [PolicyName, { role: RoleName; value: PolicyValue }] => {
			const [policy, proposal] = entry;
			return isPolicyName(policy) && !!proposal && isRoleName(proposal.role) && isPolicyValue(proposal.value);
		})
		.map(([policy, proposal]) => ({
			policy,
			value: proposal.value,
			proposer: proposal.role,
			label: `${policyLabels[policy]} -> ${'ABC'[proposal.value]}`,
		}));
	return proposals.length ? { type: 'immediate-vote', proposals } : null;
}

function isExportReplacementOption(option: string) {
	const normalized = option.toLowerCase();
	return normalized.includes('replace') && normalized.includes('export card');
}

function pendingCostMoneyEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
	actionLog: LoggedAction[],
	sourceGroupId: string,
): PendingCostEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'money' || !String(effect.note ?? '').includes('company cost')) return null;
	const companyId = resolvedBuildCompanyId(actionLog, sourceGroupId);
	if (!companyId) return null;
	const def = game.getCompanyDefinition(companyId);
	return { type: 'cost', cost: def.cost, label: def.name };
}

function resolvedBuildCompanyId(actionLog: LoggedAction[], sourceGroupId: string) {
	for (const action of actionLog.toReversed()) {
		if (!action.type.endsWith(':resolveCardEffect')) continue;
		const payload = action.payload as { sourceGroupId?: unknown; effects?: unknown[] } | undefined;
		if (payload?.sourceGroupId !== sourceGroupId) continue;
		for (const effect of cardEffectResults(payload)) {
			const source = effect.effect;
			if (
				effect.applied &&
				effect.type === 'company' &&
				effect.action === 'build' &&
				source &&
				typeof source === 'object' &&
				(source as Record<string, unknown>).action === 'build' &&
				effect.targets?.[0]
			) {
				return effect.targets[0];
			}
		}
	}
	return null;
}

function pendingTargetRoleEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
): PendingTargetRoleEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	const roles = game.activeRoleNames.filter(isPlayerClassRole);
	if (!roles.length) return null;
	if (
		(source.type === 'state:legitimacy-increment' || source.type === 'state:legitimacy-decrement') &&
		source.className === 'chosen'
	) {
		return { type: 'target-role', roles };
	}
	if (
		((source.type === 'money' && typeof source.targetCount !== 'number') ||
			(source.type === 'resource' && source.split !== true) ||
			source.type === 'resource-combination' ||
			(source.type === 'vote' && source.split !== true)) &&
		source.target === 'any'
	) {
		return { type: 'target-role', roles };
	}
	return null;
}

function pendingResourceEffect(effect: CardEffectResultPayload): PendingResourceEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	const needsResource = source.resource === 'any';
	const needsSource = source.source === 'any';
	const needsAmount =
		isObjectRecord(source.amount) && source.amount.type === 'up-to' && isResourceName(source.resource);
	if (source.type !== 'resource' || (!needsResource && !needsSource && !needsAmount)) return null;
	const resources =
		source.resource === 'any' ? tradeableResources : isResourceName(source.resource) ? [source.resource] : [];
	if (!resources.length) return null;
	return {
		type: 'resource',
		resources,
		effect: source,
		requiresSource: source.source === 'any',
		canChooseZero: needsAmount,
	};
}

function pendingResourceCombinationEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
): PendingResourceCombinationEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'resource-combination' || !Array.isArray(source.resources)) return null;
	const resources = source.resources.filter(isResourceName);
	if (!resources.length || resources.length !== source.resources.length) return null;
	const minimumEach = Math.max(0, Math.floor(typeof source.minimumEach === 'number' ? source.minimumEach : 0));
	const resolvedAmount = typeof effect.amount === 'number' ? effect.amount : undefined;
	return {
		type: 'resource-combination',
		resources,
		effect: source,
		total: resourceCombinationTotal(game, role, source, resources, minimumEach, resolvedAmount),
		minimumEach,
	};
}

function defaultResourceCombinationAmounts(source: PendingResourceCombinationEffect) {
	const amounts: Record<string, number> = {};
	let remaining = source.total;
	for (const resource of source.resources) {
		const minimum = Math.min(source.minimumEach, remaining);
		amounts[resource] = minimum;
		remaining -= minimum;
	}
	if (remaining > 0) amounts[source.resources[0]] = (amounts[source.resources[0]] ?? 0) + remaining;
	return amounts;
}

function normalizedResourceCombinationAmounts(
	source: PendingResourceCombinationEffect,
	amounts: Record<string, number>,
) {
	return Object.fromEntries(
		source.resources.map(resource => [resource, Math.max(0, Math.floor(amounts[resource] ?? 0))]),
	) as Partial<Record<Resource, number>>;
}

function resourceCombinationAmountsValid(
	source: PendingResourceCombinationEffect,
	amounts: Record<string, number> | Partial<Record<Resource, number>>,
) {
	const normalized = normalizedResourceCombinationAmounts(source, amounts as Record<string, number>);
	return (
		resourceCombinationAmountTotal(normalized) === source.total &&
		source.resources.every(resource => (normalized[resource] ?? 0) >= source.minimumEach)
	);
}

function resourceCombinationAmountTotal(amounts: Partial<Record<Resource, number>>) {
	return Object.values(amounts).reduce((total, amount) => total + (amount ?? 0), 0);
}

function resourceCombinationTotal(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	effect: Record<string, unknown>,
	resources: Resource[],
	minimumEach: number,
	resolvedAmount?: number,
) {
	const rawAmount =
		typeof resolvedAmount === 'number' ? resolvedAmount : stateEffectAmountValue(game, role, effect.amount, effect);
	return Math.max(rawAmount, resources.length * minimumEach);
}

function stateEffectAmountValue(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	amount: unknown,
	effect: Record<string, unknown>,
): number {
	if (typeof amount === 'number') return amount;
	if (amount === 'public-company') return game.data.roles.state.data.companies.length;
	if (
		amount === 'state-resource-available' &&
		isResourceName(effect.resource) &&
		effect.resource !== ResourceEnum.money
	) {
		return game.getStateResourceAvailable(effect.resource);
	}
	if (amount === 'population')
		return targetRolesForEffect(game, role, effect.target).reduce(
			(total, targetRole) => total + classPopulation(game, targetRole),
			0,
		);
	if (!isObjectRecord(amount)) return 0;
	if (amount.type === 'up-to') return stateEffectAmountValue(game, role, amount.amount, effect);
	if (amount.type === 'fraction') {
		const numerator = typeof amount.numerator === 'number' ? amount.numerator : 1;
		const denominator = typeof amount.denominator === 'number' && amount.denominator ? amount.denominator : 1;
		const base = stateEffectAmountBase(game, role, amount.of, effect);
		const value = (base * numerator) / denominator;
		if (amount.round === 'up') return Math.ceil(value);
		if (amount.round === 'down') return Math.floor(value);
		return Math.round(value);
	}
	if (amount.type === 'per' && typeof amount.amount === 'number') {
		if (amount.per === 'population')
			return (
				amount.amount *
				targetRolesForEffect(game, role, effect.target).reduce(
					(total, targetRole) => total + classPopulation(game, targetRole),
					0,
				)
			);
		if (amount.per === 'operational-company')
			return (
				amount.amount *
				targetRolesForEffect(game, role, effect.target).reduce(
					(total, targetRole) => total + operationalCompanyCount(game, targetRole),
					0,
				)
			);
		if (amount.per === 'operational-healthcare-company')
			return (
				amount.amount *
				targetRolesForEffect(game, role, effect.target).reduce(
					(total, targetRole) => total + operationalHealthcareCompanyCount(game, targetRole),
					0,
				)
			);
		if (amount.per === 'public-or-capitalist-sector-worker')
			return (
				amount.amount *
				targetRolesForEffect(game, role, effect.target).reduce(
					(total, targetRole) => total + publicOrCapitalistSectorWorkerCount(game, targetRole),
					0,
				)
			);
		if (amount.per === 'proposed-bill')
			return (
				amount.amount *
				targetRolesForEffect(game, role, amount.target ?? effect.target).reduce(
					(total, targetRole) =>
						total +
						Object.values(game.data.board.policyProposals).filter(proposal => proposal?.role === targetRole).length,
					0,
				)
			);
	}
	return 0;
}

function stateEffectAmountBase(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	base: unknown,
	effect: Record<string, unknown>,
) {
	const targets = targetRolesForEffect(game, role, effect.target);
	if (base === 'population') return targets.reduce((total, targetRole) => total + classPopulation(game, targetRole), 0);
	if (base === 'operational-company') {
		return targets.reduce((total, targetRole) => total + operationalCompanyCount(game, targetRole), 0);
	}
	if (base === 'population-or-operational-company') {
		return targets.reduce((total, targetRole) => {
			const population = classPopulation(game, targetRole);
			return total + (population || operationalCompanyCount(game, targetRole));
		}, 0);
	}
	return 0;
}

function targetRolesForEffect(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	target: unknown,
): RoleName[] {
	if (!target || target === 'self') return [role];
	if (target === 'all') return game.activeRoleNames;
	if (target === 'other') return game.activeRoleNames.filter(roleName => roleName !== role);
	if (typeof target === 'string' && isRoleName(target)) {
		return game.data.roles[target].active || target === RoleEnum.state ? [target] : [];
	}
	return [];
}

function classPopulation(game: ReturnType<typeof useGameController>['game'], role: RoleName) {
	const roleData = game.data.roles[role] as unknown as { getPopulation?: () => number };
	return typeof roleData.getPopulation === 'function' ? roleData.getPopulation() : 0;
}

function operationalCompanyCount(game: ReturnType<typeof useGameController>['game'], role: RoleName) {
	if (role === RoleEnum.workingClass) return 0;
	return game.countOperationalCompanies(role as Exclude<RoleName, typeof RoleEnum.workingClass>);
}

function operationalHealthcareCompanyCount(game: ReturnType<typeof useGameController>['game'], role: RoleName) {
	if (role === RoleEnum.workingClass) return 0;
	return game.data.roles[role].data.companies.filter(company => {
		const def = game.getCompanyDefinition(company.id);
		return def.industry === ResourceEnum.healthcare && game.isCompanyOperationalFor(company);
	}).length;
}

function publicOrCapitalistSectorWorkerCount(game: ReturnType<typeof useGameController>['game'], role: RoleName) {
	if (role !== RoleEnum.workingClass && role !== RoleEnum.middleClass) return 0;
	return game.data.roles[role].data.workers.filter(worker => {
		if (!worker.company) return false;
		const owner = game.getCompanyById(worker.company).roleName;
		return owner === RoleEnum.state || owner === RoleEnum.capitalist;
	}).length;
}

function pendingResourceSourceSplitEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
): PendingResourceSourceSplitEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (
		source.type !== 'resource' ||
		source.action !== 'buy' ||
		source.source !== 'other' ||
		!isResourceName(source.resource)
	) {
		return null;
	}
	const sources = resourcePurchaseSourceOptions(game, role, source.resource);
	if (!sources.length) return null;
	const max = resourceSourceSplitMax(game, role, source, source.resource, sources);
	if (max <= 0) return null;
	return {
		type: 'resource-source-split',
		resource: source.resource,
		sources,
		max,
	};
}

function resourcePurchaseSourceOptions(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	resource: Resource,
) {
	return (Object.values(RoleEnum) as RoleName[])
		.filter(sourceRole => sourceRole !== role && (sourceRole === RoleEnum.state || game.data.roles[sourceRole].active))
		.filter(sourceRole => roleCanPriceResource(game, sourceRole, resource))
		.map(sourceRole => ({
			id: sourceRole,
			label: roleLabels[sourceRole],
			available: resourceAvailable(game, role, sourceRole, resource),
		}))
		.filter(source => source.available > 0);
}

function resourceSourceSplitMax(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	effect: Record<string, unknown>,
	resource: Resource,
	sources: Array<{ available: number }>,
) {
	const limit = stateEffectAmountValue(game, role, effect.amount, effect);
	const available = sources.reduce((total, source) => total + source.available, 0);
	return Math.max(0, Math.min(limit, available || resourceAvailable(game, role, effect.source, resource)));
}

function defaultResourceSourceSplitAmounts(source: PendingResourceSourceSplitEffect) {
	const amounts: Record<string, number> = {};
	let remaining = source.max;
	for (const option of source.sources) {
		const amount = Math.min(option.available, remaining);
		amounts[option.id] = amount;
		remaining -= amount;
	}
	return amounts;
}

function normalizedResourceSourceSplitAmounts(
	source: PendingResourceSourceSplitEffect,
	amounts: Record<string, number>,
) {
	return Object.fromEntries(
		source.sources.map(option => [option.id, Math.max(0, Math.floor(amounts[option.id] ?? 0))]),
	) as Partial<Record<RoleName, number>>;
}

function resourceSourceSplitAmountsValid(
	source: PendingResourceSourceSplitEffect,
	amounts: Record<string, number> | Partial<Record<RoleName, number>>,
) {
	const normalized = normalizedResourceSourceSplitAmounts(source, amounts as Record<string, number>);
	const total = resourceSourceSplitAmountTotal(normalized);
	return (
		total > 0 && total <= source.max && source.sources.every(option => (normalized[option.id] ?? 0) <= option.available)
	);
}

function resourceSourceSplitAmountTotal(amounts: Partial<Record<RoleName, number>>) {
	return Object.values(amounts).reduce((total, amount) => total + (amount ?? 0), 0);
}

function pendingResourceTargetSplitEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
): PendingResourceTargetSplitEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (
		source.type !== 'resource' ||
		source.action !== 'provide' ||
		source.target !== 'any' ||
		source.split !== true ||
		!isResourceName(source.resource)
	) {
		return null;
	}
	const targets = game.activeRoleNames.filter(isPlayerClassRole).map(role => ({
		id: role,
		label: roleLabels[role],
	}));
	if (!targets.length) return null;
	return {
		type: 'resource-target-split',
		resource: source.resource,
		targets,
		max: Math.max(0, Math.floor(effect.amount)),
	};
}

function defaultResourceTargetSplitAmounts(source: PendingResourceTargetSplitEffect) {
	const amounts: Record<string, number> = {};
	if (source.targets[0]) amounts[source.targets[0].id] = source.max;
	return amounts;
}

function normalizedResourceTargetSplitAmounts(
	source: PendingResourceTargetSplitEffect,
	amounts: Record<string, number>,
) {
	return Object.fromEntries(
		source.targets.map(target => [target.id, Math.max(0, Math.floor(amounts[target.id] ?? 0))]),
	) as Partial<Record<PlayerClassRole, number>>;
}

function resourceTargetSplitAmountsValid(
	source: PendingResourceTargetSplitEffect,
	amounts: Record<string, number> | Partial<Record<PlayerClassRole, number>>,
) {
	const normalized = normalizedResourceTargetSplitAmounts(source, amounts as Record<string, number>);
	return resourceTargetSplitAmountTotal(normalized) <= source.max;
}

function resourceTargetSplitAmountsInitialized(
	source: PendingResourceTargetSplitEffect,
	amounts: Record<string, number> | Partial<Record<PlayerClassRole, number>>,
) {
	return source.targets.some(target => amounts[target.id] != null);
}

function resourceTargetSplitAmountTotal(amounts: Partial<Record<PlayerClassRole, number>>) {
	return Object.values(amounts).reduce((total, amount) => total + (amount ?? 0), 0);
}

function pendingMoneyTargetSelectionEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
): PendingMoneyTargetSelectionEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (
		source.type !== 'money' ||
		source.action !== 'provide' ||
		source.target !== 'any' ||
		typeof source.targetCount !== 'number'
	) {
		return null;
	}
	const targets = game.activeRoleNames.filter(isPlayerClassRole).map(role => ({
		id: role,
		label: roleLabels[role],
	}));
	const targetCount = Math.max(0, Math.floor(source.targetCount));
	if (!targets.length || targetCount <= 0) return null;
	return {
		type: 'money-target-selection',
		targets,
		targetCount,
		amount: Math.max(0, Math.floor(effect.amount)),
	};
}

function defaultMoneySelectionTargets(source: PendingMoneyTargetSelectionEffect) {
	return source.targets.slice(0, source.targetCount).map(target => target.id);
}

function normalizedMoneySelectionTargets(source: PendingMoneyTargetSelectionEffect, targets: PlayerClassRole[]) {
	const allowed = new Set(source.targets.map(target => target.id));
	return Array.from(new Set(targets)).filter(target => allowed.has(target));
}

function moneyTargetSelectionValid(source: PendingMoneyTargetSelectionEffect, targets: PlayerClassRole[]) {
	return normalizedMoneySelectionTargets(source, targets).length === source.targetCount;
}

function roleCanPriceResource(game: ReturnType<typeof useGameController>['game'], role: RoleName, resource: Resource) {
	const roleData = game.data.roles[role] as unknown as { getPrice?: (resource: Resource) => number };
	return typeof roleData.getPrice === 'function' && Number.isFinite(roleData.getPrice(resource));
}

function pendingVoteTargetSplitEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
): PendingVoteTargetSplitEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'vote' || source.action !== 'add-cubes' || source.split !== true) return null;
	const total = typeof effect.amount === 'number' ? effect.amount : 0;
	if (total <= 0) return null;
	const targets = game.activeRoleNames.filter(isPlayerClassRole).map(role => ({
		id: role,
		label: roleLabels[role],
		available: game.data.roles[role].data.availableVotingCubes,
	}));
	return targets.length ? { type: 'vote-target-split', targets, total } : null;
}

function defaultVoteTargetSplitAmounts(source: PendingVoteTargetSplitEffect) {
	const amounts: Record<string, number> = {};
	let remaining = source.total;
	for (const target of source.targets) {
		const amount = Math.min(target.available, remaining);
		amounts[target.id] = amount;
		remaining -= amount;
	}
	return amounts;
}

function normalizedVoteTargetSplitAmounts(source: PendingVoteTargetSplitEffect, amounts: Record<string, number>) {
	return Object.fromEntries(
		source.targets.map(target => [target.id, Math.max(0, Math.floor(amounts[target.id] ?? 0))]),
	) as Partial<Record<PlayerClassRole, number>>;
}

function voteTargetSplitAmountsValid(
	source: PendingVoteTargetSplitEffect,
	amounts: Record<string, number> | Partial<Record<PlayerClassRole, number>>,
) {
	const normalized = normalizedVoteTargetSplitAmounts(source, amounts as Record<string, number>);
	return (
		voteTargetSplitAmountTotal(normalized) === source.total &&
		source.targets.every(target => (normalized[target.id] ?? 0) <= target.available)
	);
}

function voteTargetSplitAmountTotal(amounts: Partial<Record<PlayerClassRole, number>>) {
	return Object.values(amounts).reduce((total, amount) => total + (amount ?? 0), 0);
}

function resourceSourceOptions(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	effect: Record<string, unknown>,
	resource: Resource,
) {
	if (effect.source !== 'any') return [];
	return (Object.values(RoleEnum) as RoleName[])
		.filter(sourceRole => sourceRole === RoleEnum.state || game.data.roles[sourceRole].active)
		.filter(sourceRole => resourceAvailable(game, role, sourceRole, resource) > 0)
		.map(sourceRole => ({
			id: sourceRole,
			label: roleLabels[sourceRole],
		}));
}

function resourceAmountMax(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	effect: Record<string, unknown>,
	resource: Resource,
	sourceId?: string,
) {
	const amount = effect.amount;
	const available = resourceAvailable(game, role, effect.source === 'any' ? sourceId : effect.source, resource);
	if (typeof amount === 'number') return Math.max(1, amount);
	if (amount === 'all') return Math.max(1, available);
	if (!isObjectRecord(amount)) return 1;
	if (amount.type === 'up-to') {
		if (typeof amount.amount === 'number') return Math.max(0, Math.min(amount.amount, available));
		if (amount.amount === 'available') return Math.max(0, available);
		if (amount.amount === 'population') return Math.max(1, rolePopulation(game, role));
	}
	if (amount.type === 'per' && typeof amount.amount === 'number') {
		if (amount.per === 'population') return Math.max(1, amount.amount * rolePopulation(game, role));
		if (amount.per === 'available') return Math.max(1, amount.amount * available);
	}
	return 1;
}

function resourceAvailable(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	endpoint: unknown,
	resource: Resource,
) {
	if (endpoint === 'foreign-market' || endpoint === 'market' || endpoint === 'supply' || endpoint === 'bank') return 99;
	const sourceRole = isRoleName(endpoint) ? endpoint : role;
	return game.data.roles[sourceRole].data.resources[resource]?.value ?? 0;
}

function rolePopulation(game: ReturnType<typeof useGameController>['game'], role: RoleName) {
	const roleData = game.data.roles[role] as unknown as { getPopulation?: () => number };
	return typeof roleData.getPopulation === 'function' ? roleData.getPopulation() : 1;
}

function votingInfluenceAvailable(game: ReturnType<typeof useGameController>['game'], role: RoleName) {
	return role === RoleEnum.state
		? game.data.roles.state.data.resources.personalInfluence.value
		: game.data.roles[role].data.resources.influence.value;
}

function pendingStorageResourceEffect(effect: CardEffectResultPayload): PendingStorageResourceEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'storage' || source.resource !== 'any') return null;
	return { type: 'storage-resource', resources: tradeableResources };
}

function pendingCompanyEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
): PendingCompanyEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (
		source.type !== 'company' ||
		!['produce', 'adjust-wages', 'strike', 'add-automation', 'build', 'sell', 'transfer'].includes(
			String(source.action),
		)
	) {
		return null;
	}
	const companies =
		source.action === 'build'
			? companyMarketTargets(game, role, source)
			: companyEffectChoiceOwnerRoles(game, role, source).flatMap(owner =>
					game.data.roles[owner].data.companies
						.filter(company => companyMatchesPendingCompanyEffect(game, owner, company, source))
						.map(company => ({
							id: company.id,
							label: `${roleLabels[owner]} / ${game.getCompanyDefinition(company.id).name}`,
						})),
				);
	return companies.length ? { type: 'company', companies } : null;
}

function companyMarketTargets(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	effect: Record<string, unknown>,
) {
	return companyEffectOwnerRoles(game, role, effect.target)
		.filter(owner => owner === RoleEnum.middleClass || owner === RoleEnum.capitalist)
		.flatMap(owner =>
			game.data.roles[owner].data.companyMarket
				.filter(companyId => companyMatchesPendingIndustry(game, companyId, effect.industry))
				.filter(companyId => companyMatchesPendingMinimumCost(game, companyId, effect.minimumCost))
				.filter(companyId => companyHasRequiredAutoAssignedWorkers(game, owner, companyId, effect))
				.map(companyId => {
					const def = game.getCompanyDefinition(companyId);
					return {
						id: companyId,
						label: `${roleLabels[owner]} / ${def.name} ${def.cost}`,
					};
				}),
		);
}

function companyEffectChoiceOwnerRoles(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	effect: Record<string, unknown>,
) {
	return effect.action === 'transfer'
		? companyEffectOwnerRoles(game, role, effect.source)
		: companyEffectOwnerRoles(game, role, effect.target);
}

function companyMatchesPendingCompanyEffect(
	game: ReturnType<typeof useGameController>['game'],
	owner: CompanyOwnerRole,
	company: Company,
	effect: Record<string, unknown>,
) {
	if (effect.action === 'produce') return game.isCompanyOperationalFor(company);
	if (effect.action === 'adjust-wages') return true;
	if (effect.action === 'strike') {
		return company.workers.some(workerId => game.getWorkerById(workerId).roleName === RoleEnum.workingClass);
	}
	if (effect.action === 'add-automation') {
		const def = game.getCompanyDefinition(company.id);
		return (
			owner === RoleEnum.capitalist &&
			!def.fullyAutomated &&
			!company.automationToken &&
			game.data.roles.capitalist.data.automationTokens > 0
		);
	}
	if (effect.action === 'sell') {
		return (
			(owner === RoleEnum.middleClass || owner === RoleEnum.capitalist) &&
			company.workers.every(workerId => !game.getWorkerById(workerId).worker.committed)
		);
	}
	if (effect.action === 'transfer') {
		const targetOwners = companyEffectOwnerRoles(game, owner, effect.target).filter(target => target !== owner);
		return targetOwners.some(target => game.data.roles[target].data.companies.length < companyCapacityFor(target));
	}
	return false;
}

function pendingWorkerTypeEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
): PendingWorkerTypeEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'worker' || source.action !== 'add') return null;
	if (source.workerType !== 'any' && source.target !== 'company') return null;
	const roles = workerEffectRoles(game, role, source);
	const requiresCompany = source.target === 'company';
	const companies = requiresCompany ? workerCompanyTargets(game) : [];
	const workerTypes = isCompanyWorkerType(source.workerType) ? [source.workerType] : workerTypeOptions;
	if (!roles.length || (requiresCompany && !companies.length)) return null;
	return { type: 'worker-type', workerTypes, roles, companies, requiresCompany };
}

function pendingWorkerAssignmentEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
): PendingWorkerAssignmentEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'worker' || source.action !== 'assign' || source.target !== 'company') return null;
	if (source.source === 'supply') return null;
	const workers = cardEffectWorkers(game, source);
	const companies = workerCompanyTargets(game);
	const max = workerEffectMax(source, workers.length);
	if (!workers.length || !companies.length || max < 1) return null;
	return { type: 'worker-assignment', workers, companies, max };
}

function pendingWorkerSelectionEffect(
	effect: CardEffectResultPayload,
	game: ReturnType<typeof useGameController>['game'],
): PendingWorkerSelectionEffect | null {
	if (!effectNeedsInput(effect) || !effect.effect || typeof effect.effect !== 'object') return null;
	const source = effect.effect as Record<string, unknown>;
	if (source.type !== 'worker' || source.action !== 'remove') return null;
	const workers = cardEffectWorkers(game, source);
	const max = workerEffectMax(source, workers.length);
	if (!workers.length || max < 1) return null;
	return { type: 'worker-selection', workers, max };
}

function companyEffectOwnerRoles(game: ReturnType<typeof useGameController>['game'], role: RoleName, target: unknown) {
	if (target === 'company')
		return ownerRoles.filter(owner => game.data.roles[owner].active || owner === RoleEnum.state);
	if (target === 'self' || target == null)
		return ownerRoles.includes(role as CompanyOwnerRole) ? [role as CompanyOwnerRole] : [];
	if (target === 'all') return ownerRoles.filter(owner => game.data.roles[owner].active || owner === RoleEnum.state);
	if (target === 'other')
		return ownerRoles.filter(owner => owner !== role && (game.data.roles[owner].active || owner === RoleEnum.state));
	if (isRoleName(target) && target !== RoleEnum.workingClass) return [target];
	return [];
}

function companyMatchesPendingIndustry(
	game: ReturnType<typeof useGameController>['game'],
	companyId: string,
	industry: unknown,
) {
	if (!industry || industry === 'any') return true;
	const def = game.getCompanyDefinition(companyId);
	if (industry === 'agriculture-or-luxury') return def.industry === 'food' || def.industry === 'luxury';
	return def.industry === industry;
}

function companyMatchesPendingMinimumCost(
	game: ReturnType<typeof useGameController>['game'],
	companyId: string,
	minimumCost: unknown,
) {
	if (minimumCost == null) return true;
	if (typeof minimumCost !== 'number') return true;
	return game.getCompanyDefinition(companyId).cost >= minimumCost;
}

function companyHasRequiredAutoAssignedWorkers(
	game: ReturnType<typeof useGameController>['game'],
	owner: CompanyOwnerRole,
	companyId: string,
	effect: Record<string, unknown>,
) {
	if (!effect.autoAssignRequiredWorkers || owner !== RoleEnum.middleClass) return true;
	const requiredSlots = game
		.getCompanyDefinition(companyId)
		.workers.filter(slot => !slot.optional && slot.roles.includes(RoleEnum.middleClass));
	if (!requiredSlots.length) return true;
	const availableWorkers = game.data.roles.middleClass.data.workers.filter(
		worker => !worker.company && !worker.committed && !worker.union,
	);
	const used = new Set<CompanyWorker['id']>();
	const workerIds: CompanyWorker['id'][] = [];
	for (const slot of requiredSlots) {
		const worker = availableWorkers.find(item => !used.has(item.id) && companyWorkerMatchesSlot(item, slot));
		if (!worker) return false;
		used.add(worker.id);
		workerIds.push(worker.id);
	}
	return game.canWorkersFillCompany(workerIds, companyId);
}

function companyWorkerMatchesSlot(worker: CompanyWorker, slot: CompanyCard['workers'][number]) {
	if (!slot.roles.includes(worker.role)) return false;
	return slot.type === WorkerTypeEnum.unskilled || slot.type === worker.type;
}

function companyCapacityFor(owner: CompanyOwnerRole) {
	if (owner === RoleEnum.capitalist) return 12;
	if (owner === RoleEnum.middleClass) return 8;
	return 3;
}

const workerTypeOptions = Object.values(WorkerTypeEnum) as CompanyWorkerType[];

function workerEffectRoles(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	effect: Record<string, unknown>,
): WorkingMiddleRole[] {
	if (effect.target === 'unemployed-workers' && isWorkingMiddleRole(role)) return [role];
	if (effect.target === 'company') {
		const preferred = isWorkingMiddleRole(role) ? [role] : [];
		return preferred.length ? preferred : game.activeRoleNames.filter(isWorkingMiddleRole);
	}
	if (isWorkingMiddleRole(role)) return [role];
	return game.activeRoleNames.filter(isWorkingMiddleRole);
}

function cardEffectWorkers(
	game: ReturnType<typeof useGameController>['game'],
	effect: Record<string, unknown>,
): CompanyWorker[] {
	return ([RoleEnum.workingClass, RoleEnum.middleClass] as const)
		.flatMap(role => game.data.roles[role].data.workers)
		.filter(worker => workerMatchesPendingEffect(worker, effect));
}

function workerMatchesPendingEffect(worker: CompanyWorker, effect: Record<string, unknown>) {
	if (typeof effect.workerType === 'string' && effect.workerType !== 'any' && worker.type !== effect.workerType) {
		return false;
	}
	if (worker.committed || worker.union) return false;
	if (effect.source === 'unemployed-workers') return !worker.company;
	if (effect.source === 'company') return !!worker.company;
	return true;
}

function workerEffectMax(effect: Record<string, unknown>, available: number) {
	const amount = effect.amount;
	if (typeof amount === 'number') return amount;
	if (amount === 'all') return available;
	if (isObjectRecord(amount) && amount.type === 'up-to') {
		return typeof amount.amount === 'number' ? amount.amount : available;
	}
	return 1;
}

function workerCompanyTargets(game: ReturnType<typeof useGameController>['game']) {
	return ownerRoles.flatMap(owner =>
		game.data.roles[owner].data.companies
			.filter(company => {
				const def = game.getCompanyDefinition(company.id);
				return !def.fullyAutomated && company.workers.length < def.workers.length;
			})
			.map(company => {
				const def = game.getCompanyDefinition(company.id);
				return {
					id: company.id,
					label: `${roleLabels[owner]} / ${def.name} ${company.workers.length}/${def.workers.length}`,
				};
			}),
	);
}

function isWorkingMiddleRole(role: RoleName): role is WorkingMiddleRole {
	return role === RoleEnum.workingClass || role === RoleEnum.middleClass;
}

function workerTypeLabel(type: CompanyWorkerType) {
	return type === WorkerTypeEnum.unskilled ? 'Unskilled' : resourceLabels[type];
}

function stableNumberList(previous: number[], next: number[]) {
	return previous.length === next.length && previous.every((value, index) => value === next[index]) ? previous : next;
}

function isCompanyWorkerType(value: unknown): value is CompanyWorkerType {
	return typeof value === 'string' && workerTypeOptions.includes(value as CompanyWorkerType);
}

function isResourceName(value: unknown): value is Resource {
	return Object.values(ResourceEnum).includes(value as Resource);
}

function isPlayerClassRole(role: unknown): role is PlayerClassRole {
	return isRoleName(role) && role !== RoleEnum.state;
}

function isRoleName(value: unknown): value is RoleName {
	return Object.values(RoleEnum).includes(value as RoleName);
}

function isAmbiguousSingleOptionChoice(options: string[], stateEffects: Array<{ type?: string; action?: string }>) {
	if (options.length !== 1 || stateEffects.length < 2) return false;
	const [first] = stateEffects;
	return stateEffects.every(stateEffect => effectFamily(stateEffect) === effectFamily(first));
}

function effectFamily(effect: { type?: string; action?: string }) {
	return `${effect.type ?? ''}:${effect.action ?? ''}`;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object';
}

function policyChoices(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	effect: PendingPolicyEffect,
) {
	const policies = effect.policy ? [effect.policy] : policyOptionsForEffect(game, role, effect);
	return policies
		.map(policy => ({
			policy,
			values: policyValuesForEffect(game, effect, policy),
		}))
		.filter(item => item.values.length);
}

function policyOptionsForEffect(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	effect: PendingPolicyEffect,
) {
	if (effect.action === 'discard-proposal') {
		return Object.entries(game.data.board.policyProposals)
			.filter((entry): entry is [PolicyName, { role: RoleName; value: PolicyValue }] => {
				const [policy, proposal] = entry;
				return isPolicyName(policy) && !!proposal && proposal.role !== role;
			})
			.map(([policy]) => policy);
	}
	return Object.values(PolicyEnum) as PolicyName[];
}

function policyValuesForEffect(
	game: ReturnType<typeof useGameController>['game'],
	effect: PendingPolicyEffect,
	policy: PolicyName,
) {
	if (effect.action === 'discard-proposal') {
		const proposal = game.data.board.policyProposals[policy];
		return proposal ? [proposal.value] : [];
	}
	if (effect.action === 'block-proposals') return [game.data.board.policies[policy]];
	if (
		effect.action === 'propose' &&
		(game.data.board.policyProposals[policy] || game.data.board.policyProposalLocks[policy])
	) {
		return [];
	}
	const current = game.data.board.policies[policy];
	const values =
		effect.placement === 'any-section'
			? ([0, 1, 2] as PolicyValue[])
			: ([current - 1, current + 1].filter(item => item >= 0 && item <= 2) as PolicyValue[]);
	return values.filter(item => item !== current);
}

function isPolicyName(value: unknown): value is PolicyName {
	return Object.values(PolicyEnum).includes(value as PolicyName);
}

function isPolicyValue(value: unknown): value is PolicyValue {
	return value === 0 || value === 1 || value === 2;
}

const CardHand: React.FC<{
	role: RoleName;
	canPlay?: boolean;
	onPlay: (cardId: ActionCard['id']) => void;
	onHover?: (card: ActionCard) => void;
	onLeave?: () => void;
}> = ({ role, canPlay = true, onPlay, onHover, onLeave }) => {
	const { game } = useGameController();
	const hand = game.data.roles[role].data.actionHand
		.map(cardId => actionCardsByRole[role].find(card => card.id === cardId))
		.filter(Boolean) as ActionCard[];
	return (
		<HandStrip>
			{hand.map(card => {
				const image = assetUrl(card.frontImage);
				const requirements = card.requirements
					?.map(requirement => (requirement.type === 'policy' ? requirement.policies.join('/') : requirement.type))
					.join(', ');
				return (
					<ActionCardButton
						key={card.id}
						type='button'
						data-testid={`action-card:${card.id}`}
						disabled={!canPlay}
						onMouseEnter={() => onHover?.(card)}
						onMouseLeave={onLeave}
						onFocus={() => onHover?.(card)}
						onBlur={onLeave}
						onClick={() => onPlay(card.id)}
					>
						{image ? <img src={image} alt='' /> : null}
						<strong>{_.startCase(card.name.toLowerCase())}</strong>
						<span>{requirements || 'No requirement'}</span>
					</ActionCardButton>
				);
			})}
		</HandStrip>
	);
};

const ActionControls: React.FC<{ role: RoleName; safe: (fn: () => void) => void }> = ({ role, safe }) => {
	return (
		<ActionSections>
			<TurnActions role={role} safe={safe} />
			{role === RoleEnum.middleClass ? <MiddleClassSetupWorkerChoice safe={safe} /> : null}
			{role === RoleEnum.workingClass || role === RoleEnum.middleClass ? (
				<>
					<WorkerAssignment role={role} safe={safe} />
					<BuyGoods role={role} safe={safe} />
					<UseServices role={role} safe={safe} />
				</>
			) : null}
			<PoliticalActions role={role} safe={safe} />
			{role === RoleEnum.middleClass || role === RoleEnum.capitalist ? (
				<>
					<CompanyActions role={role} safe={safe} />
					<PriceWageActions role={role} safe={safe} />
					<ForeignMarketAction role={role} safe={safe} />
				</>
			) : null}
			{role === RoleEnum.capitalist ? <CapitalistActions safe={safe} /> : null}
			{role === RoleEnum.state ? <StateActions safe={safe} /> : null}
			{role === RoleEnum.workingClass ? <WorkingClassActions safe={safe} /> : null}
		</ActionSections>
	);
};

const MiddleClassSetupWorkerChoice: React.FC<{ safe: (fn: () => void) => void }> = ({ safe }) => {
	const { game, chooseMiddleClassSetupWorker } = useGameController();
	const role = game.data.roles.middleClass;
	const workerId = role.data.choosableSkilledWorkerId;
	const worker = workerId ? role.worker(workerId, { safe: true }) : null;
	if (!worker || worker.company || worker.union || worker.committed) return null;
	return (
		<ActionSection>
			<SectionTitle>Setup Worker</SectionTitle>
			<SetupWorkerChoice>
				{skilledWorkerTypes.map(type => {
					const available = role.data.availableWorkers[type] + (worker.type === type ? 1 : 0);
					const demand = middleClassMarketDemand(game, type);
					return (
						<button
							key={type}
							type='button'
							data-selected={worker.type === type}
							disabled={available <= 0}
							onClick={() => safe(() => chooseMiddleClassSetupWorker(type))}
						>
							<WorkerIcon role={RoleEnum.middleClass} type={type} height={0.92} />
							<span>{resourceLabels[type]}</span>
							<small>{demand ? `${demand} market` : `${available} left`}</small>
						</button>
					);
				})}
			</SetupWorkerChoice>
		</ActionSection>
	);
};

function middleClassMarketDemand(game: ReturnType<typeof useGameController>['game'], type: CompanyWorkerType) {
	return game.data.roles.middleClass.data.companyMarket.reduce((count, companyId) => {
		const def = game.getCompanyDefinition(companyId);
		return count + def.workers.filter(slot => slot.roles.includes(RoleEnum.middleClass) && slot.type === type).length;
	}, 0);
}

const TurnActions: React.FC<{ role: RoleName; safe: (fn: () => void) => void }> = ({ role, safe }) => {
	const controller = useGameController();
	const benefits =
		role !== RoleEnum.state && controller.game.data.roles.state.active
			? controller.game.data.roles.state.getBenefits(role).length
			: 0;
	return (
		<ActionSection>
			<SectionTitle>Turn</SectionTitle>
			<ButtonRow>
				<button type='button' onClick={() => safe(() => controller.performTurnAction(`${role}:pass` as any))}>
					Pass Main
				</button>
				<button type='button' onClick={() => safe(() => controller.performTurnAction(`${role}:skip` as any))}>
					Skip Free
				</button>
				<button type='button' onClick={() => safe(controller.finishCurrentRole)}>
					Finish Role
				</button>
				{role !== RoleEnum.state ? (
					<button
						type='button'
						disabled={!benefits}
						onClick={() => safe(() => controller.performTurnAction(`${role}:receiveBenefits` as any))}
					>
						Benefits
					</button>
				) : null}
			</ButtonRow>
		</ActionSection>
	);
};

const PoliticalActions: React.FC<{ role: RoleName; safe: (fn: () => void) => void }> = ({ role, safe }) => {
	const { game, performTurnAction } = useGameController();
	const proposalPolicyOptions = Object.values(PolicyEnum).filter(
		policy => !game.data.board.policyProposals[policy] && !game.data.board.policyProposalLocks[policy],
	);
	const proposalPolicySignature = proposalPolicyOptions.join('|');
	const firstPolicy = proposalPolicyOptions[0];
	const [policy, setPolicy] = React.useState<PolicyName>(firstPolicy ?? PolicyEnum.fiscalPolicy);
	const current = game.data.board.policies[policy];
	const values = ([current - 1, current + 1] as PolicyValue[]).filter(value => value >= 0 && value <= 2);
	const [value, setValue] = React.useState<PolicyValue>((values[0] ?? current) as PolicyValue);
	const [immediateVote, setImmediateVote] = React.useState(false);
	const [votes, setVotes] = React.useState<Record<string, boolean>>({});
	const [influence, setInfluence] = React.useState<Record<string, number>>({});
	const immediateVoteInfluence = votingInfluenceAvailable(game, role);
	const useImmediateVote = immediateVote && immediateVoteInfluence > 0;

	React.useEffect(() => {
		if (firstPolicy && !proposalPolicyOptions.includes(policy)) setPolicy(firstPolicy);
		const nextValues = (
			[game.data.board.policies[policy] - 1, game.data.board.policies[policy] + 1] as PolicyValue[]
		).filter(item => item >= 0 && item <= 2);
		setValue((nextValues[0] ?? game.data.board.policies[policy]) as PolicyValue);
	}, [firstPolicy, game.data.board.policies, policy, proposalPolicySignature]);

	const toggleVote = (roleName: RoleName) => {
		setVotes(current => ({
			...current,
			[roleName]: !(current[roleName] ?? roleName === role),
		}));
	};
	const immediateVoteSpend = () =>
		Object.fromEntries(
			game.activeRoleNames.map(roleName => [
				roleName,
				Math.min(Math.max(0, influence[roleName] ?? 0), votingInfluenceAvailable(game, roleName)),
			]),
		);

	return (
		<ActionSection>
			<SectionTitle>Politics</SectionTitle>
			<FormRow>
				<select value={policy} onChange={event => setPolicy(event.target.value as PolicyName)}>
					{proposalPolicyOptions.map(item => (
						<option key={item} value={item}>
							{policyLabels[item]}
						</option>
					))}
				</select>
				<select value={value} onChange={event => setValue(Number(event.target.value) as PolicyValue)}>
					{values.map(item => (
						<option key={item} value={item}>
							{'ABC'[item]}
						</option>
					))}
				</select>
				<button
					type='button'
					disabled={!proposalPolicyOptions.includes(policy)}
					onClick={() =>
						safe(() =>
							performTurnAction(
								`${role}:proposeBill` as any,
								{
									policy,
									value,
									immediateVote: useImmediateVote,
									preferences: useImmediateVote
										? Object.fromEntries(
												game.activeRoleNames.map(roleName => [roleName, votes[roleName] ?? roleName === role]),
											)
										: undefined,
									influence: useImmediateVote ? immediateVoteSpend() : undefined,
								} as any,
								useImmediateVote ? 'Propose + immediate vote' : 'Propose bill',
							),
						)
					}
				>
					Propose
				</button>
			</FormRow>
			<ButtonRow>
				{role !== RoleEnum.state ? (
					<button type='button' onClick={() => safe(() => performTurnAction(`${role}:applyPoliticalPressure` as any))}>
						+3 Cubes
					</button>
				) : null}
				<label>
					<input
						type='checkbox'
						checked={useImmediateVote}
						disabled={immediateVoteInfluence <= 0}
						onChange={event => setImmediateVote(event.target.checked)}
					/>
					Immediate Vote {immediateVoteInfluence}
				</label>
			</ButtonRow>
			{useImmediateVote ? (
				<ElectionCard>
					<strong>
						{policyLabels[policy]} {'->'} {'ABC'[value]}
					</strong>
					{game.activeRoleNames.map(roleName => {
						const maxInfluence = votingInfluenceAvailable(game, roleName);
						const amount = Math.min(Math.max(0, influence[roleName] ?? 0), maxInfluence);
						return (
							<ElectionVote key={roleName}>
								<label>
									<input
										type='checkbox'
										checked={votes[roleName] ?? roleName === role}
										onChange={() => toggleVote(roleName)}
									/>
									{roleLabels[roleName]}
								</label>
								<input
									type='number'
									min={0}
									max={maxInfluence}
									value={amount}
									onChange={event => setInfluence(current => ({ ...current, [roleName]: Number(event.target.value) }))}
								/>
							</ElectionVote>
						);
					})}
				</ElectionCard>
			) : null}
		</ActionSection>
	);
};

const WorkerAssignment: React.FC<{ role: WorkingMiddleRole; safe: (fn: () => void) => void }> = ({ role, safe }) => {
	const { game, performTurnAction } = useGameController();
	const workers = getAssignableWorkers(game, role);
	const targets = eligibleAssignmentTargets(game, role);
	const workerIds = workers.map(worker => worker.id).join(':');
	const targetIds = targets.map(item => item.id).join(':');
	const [target, setTarget] = React.useState(targets[0]?.id ?? '');
	const [selected, setSelected] = React.useState<number[]>([]);

	React.useEffect(() => {
		setTarget(targets[0]?.id ?? '');
		setSelected([]);
	}, [game, game.data.round, game.data.turn, role]);

	React.useEffect(() => {
		setTarget(current => (targets.some(item => item.id === current) ? current : (targets[0]?.id ?? '')));
		setSelected(current => current.filter(id => workers.some(worker => worker.id === id)));
	}, [role, targetIds, workerIds]);

	const toggleWorker = (id: number) => {
		setSelected(current => (current.includes(id) ? current.filter(item => item !== id) : [...current, id].slice(0, 3)));
	};

	return (
		<ActionSection>
			<SectionTitle>Assign Workers</SectionTitle>
			<FormRow>
				<select
					value={target}
					data-testid={`assign-workers-target:${role}`}
					onChange={event => setTarget(event.target.value)}
				>
					{targets.map(item => (
						<option key={item.id} value={item.id}>
							{item.label}
						</option>
					))}
				</select>
				<button
					type='button'
					data-testid={`assign-workers-submit:${role}`}
					disabled={!selected.length || !target}
					onClick={() =>
						safe(() => {
							const input = selected.map(workerId => {
								if (target.startsWith('union:')) return { target: 'union', workerId };
								return { target: 'company', workerId, companyId: target };
							});
							performTurnAction(`${role}:assignWorkers` as any, input as any, 'Assign workers');
						})
					}
				>
					Assign {selected.length || ''}
				</button>
			</FormRow>
			<WorkerPicker>
				{workers.map(worker => (
					<button
						key={worker.id}
						type='button'
						data-testid={`assign-worker:${role}:${worker.id}`}
						data-selected={selected.includes(worker.id)}
						onClick={() => toggleWorker(worker.id)}
					>
						{workerLabel(worker)} #{worker.id}
					</button>
				))}
			</WorkerPicker>
			{role === RoleEnum.workingClass ? <UnionReadiness /> : null}
		</ActionSection>
	);
};

const UnionReadiness: React.FC = () => {
	const { game } = useGameController();
	return (
		<UnionGrid>
			{getUnionStats(game).map(stat => (
				<UnionCell key={stat.industry} data-ready={stat.ready} data-built={stat.hasUnion}>
					<ResourceIcon name={stat.industry} height={0.95} />
					<span>{stat.working}/4</span>
				</UnionCell>
			))}
		</UnionGrid>
	);
};

const BuyGoods: React.FC<{ role: WorkingMiddleRole; safe: (fn: () => void) => void }> = ({ role, safe }) => {
	const { game, performTurnAction } = useGameController();
	const [resource, setResource] = React.useState<CompanyTradeableResource>(ResourceEnum.food);
	const [counts, setCounts] = React.useState<BuyGoodsCounts>(() => emptyBuyGoodsCounts());
	const rawOptions = buyGoodsSources.map(source =>
		buyGoodsSourceOption(game, role, source, resource, counts[source] ?? 0),
	);
	const priceRanks = rawOptions
		.filter(option => option.canUse)
		.map(option => option.price)
		.toSorted((a, b) => a - b);
	const options = rawOptions.map(option => {
		const rank = option.canUse ? priceRanks.findIndex(price => price >= option.price) + 1 : 0;
		return { ...option, rank, note: option.canUse && rank ? `${option.note} #${rank}` : option.note };
	});
	const selectedSourceCount = options.filter(option => option.count > 0).length;
	const purchases = options
		.filter(option => option.count > 0)
		.map(option => ({ resource, source: option.source, count: option.count }));
	const totalUnits = purchases.reduce((sum, item) => sum + item.count, 0);
	const totalCost = options.reduce((sum, option) => sum + option.count * option.price, 0);
	const moneyAvailable = game.data.roles[role].data.resources.money.value;
	const canBuy = purchases.length > 0 && purchases.length <= 2 && totalCost <= moneyAvailable;

	React.useEffect(() => {
		setCounts(emptyBuyGoodsCounts());
	}, [role, resource, game.data.round, game.data.turn]);

	const setSourceCount = (source: BuyGoodsAndServicesSources, nextCount: number) => {
		setCounts(current => {
			const currentCount = current[source] ?? 0;
			const option = buyGoodsSourceOption(game, role, source, resource, currentCount);
			const clamped = Math.min(option.maxCount, Math.max(0, Math.floor(Number.isFinite(nextCount) ? nextCount : 0)));
			const next = { ...current, [source]: clamped };
			const selected = buyGoodsSources.filter(item => (next[item] ?? 0) > 0);
			if (selected.length > 2 && currentCount === 0 && clamped > 0) return current;
			return next;
		});
	};

	return (
		<ActionSection>
			<SectionTitle>Buy Goods</SectionTitle>
			<BuyGoodsToolbar>
				<label>
					<ResourceIcon name={resource} height={0.86} />
					<select value={resource} onChange={event => setResource(event.target.value as CompanyTradeableResource)}>
						{buyGoodsResources.map(item => (
							<option key={item} value={item}>
								{resourceLabels[item]}
							</option>
						))}
					</select>
				</label>
				<BuyGoodsTotal data-over={totalCost > moneyAvailable}>
					<span>{totalUnits} units</span>
					<b>Cost {totalCost}</b>
					<small>{moneyAvailable} cash</small>
				</BuyGoodsTotal>
				<button
					type='button'
					disabled={!canBuy}
					onClick={() =>
						safe(() => {
							performTurnAction(
								`${role}:buyGoodsAndServices` as any,
								purchases as any,
								`Buy ${totalUnits} ${resourceLabels[resource]}`,
							);
							setCounts(emptyBuyGoodsCounts());
						})
					}
				>
					Buy
				</button>
			</BuyGoodsToolbar>
			<BuySourceGrid>
				{options.map(option => {
					const lockedBySourceLimit = option.count === 0 && selectedSourceCount >= 2;
					const disabled = !option.canUse || lockedBySourceLimit;
					return (
						<BuySourceCard
							key={option.source}
							data-selected={option.count > 0}
							data-disabled={disabled}
							data-best={option.rank === 1 && option.canUse}
						>
							<BuySourceHeader>
								<span>{option.label}</span>
								<b>{option.price === 0 ? 'Free' : `${option.price}/ea`}</b>
							</BuySourceHeader>
							<BuySourceStats>
								<span>
									Stock <b>{option.availableLabel}</b>
								</span>
								<span>
									Max <b>{option.maxCount}</b>
								</span>
							</BuySourceStats>
							<BuySourceStepper>
								<button
									type='button'
									aria-label={`${option.label} decrease ${resourceLabels[resource]}`}
									disabled={option.count <= 0}
									onClick={() => setSourceCount(option.source, option.count - 1)}
								>
									-
								</button>
								<input
									type='number'
									aria-label={`${option.label} amount ${resourceLabels[resource]}`}
									min={0}
									max={option.maxCount}
									value={option.count}
									disabled={disabled && option.count === 0}
									onChange={event => setSourceCount(option.source, Number(event.target.value))}
								/>
								<button
									type='button'
									aria-label={`${option.label} increase ${resourceLabels[resource]}`}
									disabled={disabled || option.count >= option.maxCount}
									onClick={() => setSourceCount(option.source, option.count + 1)}
								>
									+
								</button>
								<button
									type='button'
									aria-label={`${option.label} max ${resourceLabels[resource]}`}
									disabled={disabled || option.maxCount <= 0}
									onClick={() => setSourceCount(option.source, option.maxCount)}
								>
									Max
								</button>
							</BuySourceStepper>
							<BuySourceNote>{lockedBySourceLimit ? '2 sources' : option.note}</BuySourceNote>
						</BuySourceCard>
					);
				})}
			</BuySourceGrid>
		</ActionSection>
	);
};

type BuyGoodsCounts = Record<BuyGoodsAndServicesSources, number>;

function emptyBuyGoodsCounts(): BuyGoodsCounts {
	return {
		[RoleEnum.capitalist]: 0,
		[RoleEnum.middleClass]: 0,
		[RoleEnum.state]: 0,
		'foreign-market': 0,
	};
}

function buyGoodsSourceOption(
	game: ReturnType<typeof useGameController>['game'],
	role: WorkingMiddleRole,
	source: BuyGoodsAndServicesSources,
	resource: CompanyTradeableResource,
	rawCount: number,
) {
	const population = game.data.roles[role].getPopulation();
	const sells = buyGoodsSourceSells(game, source, resource);
	const available = sells ? buyGoodsSourceAvailable(game, source, resource) : 0;
	const maxCount = Math.min(population, Number.isFinite(available) ? available : population);
	const count = Math.min(maxCount, Math.max(0, Math.floor(Number.isFinite(rawCount) ? rawCount : 0)));
	const price = sells ? buyGoodsSourcePrice(game, role, source, resource) : 0;
	const note = buyGoodsSourceNote(game, role, source, resource, sells, available, maxCount, price);
	return {
		source,
		label: source === 'foreign-market' ? 'Foreign' : roleLabels[source],
		price,
		available,
		availableLabel: Number.isFinite(available) ? `${available}` : 'open',
		maxCount,
		count,
		canUse: sells && maxCount > 0,
		note,
		rank: 0,
	};
}

function buyGoodsSourceSells(
	game: ReturnType<typeof useGameController>['game'],
	source: BuyGoodsAndServicesSources,
	resource: CompanyTradeableResource,
) {
	if (source === 'foreign-market') return resource === ResourceEnum.food || resource === ResourceEnum.luxury;
	if (source === RoleEnum.capitalist) return resource !== ResourceEnum.influence;
	if (source === RoleEnum.middleClass) return game.data.roles.middleClass.active && resource !== ResourceEnum.influence;
	return true;
}

function buyGoodsSourceAvailable(
	game: ReturnType<typeof useGameController>['game'],
	source: BuyGoodsAndServicesSources,
	resource: CompanyTradeableResource,
) {
	if (source === 'foreign-market') return Number.POSITIVE_INFINITY;
	if (source === RoleEnum.middleClass && resource !== ResourceEnum.influence) {
		return game.data.roles.middleClass.data.producedResources[resource].value;
	}
	return game.data.roles[source].data.resources[resource].value;
}

function buyGoodsSourcePrice(
	game: ReturnType<typeof useGameController>['game'],
	role: WorkingMiddleRole,
	source: BuyGoodsAndServicesSources,
	resource: CompanyTradeableResource,
) {
	if (source === RoleEnum.middleClass && role === RoleEnum.middleClass) return 0;
	if (source === 'foreign-market') {
		if (resource === ResourceEnum.food || resource === ResourceEnum.luxury) {
			return game.getForeignMarketPrice(resource, { payTarriff: true });
		}
		return 0;
	}
	return (game.data.roles[source] as unknown as { getPrice: (resource: CompanyTradeableResource) => number }).getPrice(
		resource,
	);
}

function buyGoodsSourceNote(
	game: ReturnType<typeof useGameController>['game'],
	role: WorkingMiddleRole,
	source: BuyGoodsAndServicesSources,
	resource: CompanyTradeableResource,
	sells: boolean,
	available: number,
	maxCount: number,
	price: number,
) {
	if (!sells) return source === RoleEnum.middleClass && !game.data.roles.middleClass.active ? 'Inactive' : 'No market';
	if (maxCount <= 0) return available <= 0 ? 'No stock' : 'Pop limit';
	if (source === RoleEnum.middleClass && role === RoleEnum.middleClass) return 'Own stock';
	if (source === 'foreign-market' && (resource === ResourceEnum.food || resource === ResourceEnum.luxury)) {
		const tariff = game.getForeignMarketTariff(resource, { payTarriff: true });
		return tariff ? `Tariff ${tariff}` : 'No tariff';
	}
	return price === 0 ? 'Policy free' : 'Local';
}

const UseServices: React.FC<{ role: WorkingMiddleRole; safe: (fn: () => void) => void }> = ({ role, safe }) => {
	const { game, performTurnAction } = useGameController();
	const workers = game.data.roles[role].data.workers;
	const availableWorkers = game.data.roles[role].data.availableWorkers;
	const skilledWorkerTypes = Object.values(WorkerTypeEnum).filter(
		(item): item is CompanyWorkerType => item !== WorkerTypeEnum.unskilled,
	);
	const healthcareWorkerTypes = skilledWorkerTypes.filter(item => availableWorkers[item] > 0);
	const needsHealthcareWorkerType = availableWorkers.unskilled <= 0;
	const [healthcareType, setHealthcareType] = React.useState<CompanyWorkerType>(
		healthcareWorkerTypes[0] ?? WorkerTypeEnum.food,
	);
	const [workerId, setWorkerId] = React.useState(workers[0]?.id ?? 0);
	const [type, setType] = React.useState<CompanyWorkerType>(WorkerTypeEnum.food);
	const educationWorker = workers.find(worker => worker.id === workerId) ?? workers[0];
	const educationTypes = skilledWorkerTypes.filter(
		item =>
			availableWorkers[item] > 0 &&
			educationWorker?.type !== item &&
			canEducateWorkerToType(game, educationWorker, item),
	);
	React.useEffect(() => {
		if (healthcareWorkerTypes.length && !healthcareWorkerTypes.includes(healthcareType)) {
			setHealthcareType(healthcareWorkerTypes[0]);
		}
	}, [healthcareType, healthcareWorkerTypes]);
	React.useEffect(() => {
		if (workers.length && !workers.some(worker => worker.id === workerId)) {
			setWorkerId(workers[0].id);
		}
	}, [workerId, workers]);
	React.useEffect(() => {
		if (educationTypes.length && !educationTypes.includes(type)) {
			setType(educationTypes[0]);
		}
	}, [educationTypes, type]);
	return (
		<ActionSection>
			<SectionTitle>Needs</SectionTitle>
			<ButtonRow>
				<button
					type='button'
					disabled={needsHealthcareWorkerType && healthcareWorkerTypes.length === 0}
					onClick={() =>
						safe(() =>
							performTurnAction(
								`${role}:useHealthcare` as any,
								needsHealthcareWorkerType ? ({ workerType: healthcareType } as any) : ({} as any),
								'Use Health',
							),
						)
					}
				>
					Use Health
				</button>
				<button type='button' onClick={() => safe(() => performTurnAction(`${role}:useLuxury` as any))}>
					Use Luxury
				</button>
				<button type='button' onClick={() => safe(() => performTurnAction(`${role}:payLoan` as any))}>
					Pay Loan
				</button>
			</ButtonRow>
			{needsHealthcareWorkerType ? (
				<FormRow>
					<select value={healthcareType} onChange={event => setHealthcareType(event.target.value as CompanyWorkerType)}>
						{healthcareWorkerTypes.map(item => (
							<option key={item} value={item}>
								{industryLabels[item as Industry]}
							</option>
						))}
					</select>
				</FormRow>
			) : null}
			<FormRow>
				<select value={workerId} onChange={event => setWorkerId(Number(event.target.value))}>
					{workers.map(worker => (
						<option key={worker.id} value={worker.id}>
							#{worker.id} {workerLabel(worker)}
						</option>
					))}
				</select>
				<select value={type} onChange={event => setType(event.target.value as CompanyWorkerType)}>
					{educationTypes.map(item => (
						<option key={item} value={item}>
							{industryLabels[item as Industry]}
						</option>
					))}
				</select>
				<button
					type='button'
					disabled={!educationWorker || educationTypes.length === 0}
					onClick={() =>
						safe(() => performTurnAction(`${role}:useEducation` as any, { workerId, type } as any, 'Use Education'))
					}
				>
					Educate
				</button>
			</FormRow>
		</ActionSection>
	);
};

function canEducateWorkerToType(
	game: ReturnType<typeof useGameController>['game'],
	worker: CompanyWorker | undefined,
	type: CompanyWorkerType,
) {
	if (!worker || type === WorkerTypeEnum.unskilled || worker.type === type) return false;
	if (!worker.company) return true;
	const { company } = game.getCompanyById(worker.company);
	return game.canWorkersFillCompany(company.workers, company.id, {
		workerTypes: { [worker.id]: type },
	});
}

function autofillBuildWorkersForRole(
	game: ReturnType<typeof useGameController>['game'],
	companyId: Company['id'],
	workerRole: WorkingMiddleRole,
	candidates: CompanyWorker[],
) {
	const def = game.getCompanyDefinition(companyId);
	const requiredSlots = def.workers.filter(slot => !slot.optional && slot.roles.includes(workerRole));
	const skilledSlots = requiredSlots.filter(slot => slot.type !== WorkerTypeEnum.unskilled);
	const unskilledSlots = requiredSlots.filter(slot => slot.type === WorkerTypeEnum.unskilled);
	const unskilledFirst = [...candidates].sort((a, b) => {
		if (a.type === WorkerTypeEnum.unskilled && b.type !== WorkerTypeEnum.unskilled) return -1;
		if (a.type !== WorkerTypeEnum.unskilled && b.type === WorkerTypeEnum.unskilled) return 1;
		return 0;
	});
	const result: CompanyWorker['id'][] = [];
	const fillSlot = (slot: CompanyCard['workers'][number], pool: CompanyWorker[]) => {
		const candidate = pool.find(worker => {
			if (result.includes(worker.id)) return false;
			if (!slot.roles.includes(worker.role)) return false;
			return slot.type === WorkerTypeEnum.unskilled || slot.type === worker.type;
		});
		if (!candidate) return false;
		result.push(candidate.id);
		return true;
	};
	for (const slot of skilledSlots) {
		if (!fillSlot(slot, candidates)) return [];
	}
	for (const slot of unskilledSlots) {
		if (!fillSlot(slot, unskilledFirst)) return [];
	}
	return game.canWorkersFillCompany(result, companyId) ? result : [];
}

function autofillMiddleClassEmployee(
	game: ReturnType<typeof useGameController>['game'],
	companyId: Company['id'],
	requiredWorkers: CompanyWorker['id'][],
) {
	const def = game.getCompanyDefinition(companyId);
	const selected = new Set(requiredWorkers);
	const result: CompanyWorker['id'][] = [];
	const candidates = getUnemployedWorkers(game, RoleEnum.workingClass).filter(worker => !worker.committed);
	for (const slot of def.workers.filter(slot => slot.optional && slot.roles.includes(RoleEnum.workingClass))) {
		const pool = [...candidates].sort((a, b) => {
			if (a.type === WorkerTypeEnum.unskilled && b.type !== WorkerTypeEnum.unskilled) return -1;
			if (a.type !== WorkerTypeEnum.unskilled && b.type === WorkerTypeEnum.unskilled) return 1;
			return 0;
		});
		const worker = pool.find(candidate => {
			if (selected.has(candidate.id) || result.includes(candidate.id)) return false;
			return slot.type === WorkerTypeEnum.unskilled || slot.type === candidate.type;
		});
		if (worker) result.push(worker.id);
	}
	return game.canWorkersFillCompany([...requiredWorkers, ...result], companyId) ? result : [];
}

function buildHasOptionalWorkingEmployee(def: CompanyCard) {
	return def.workers.some(slot => slot.optional && slot.roles.includes(RoleEnum.workingClass));
}

function validateBuildPlan(
	game: ReturnType<typeof useGameController>['game'],
	role: typeof RoleEnum.middleClass | typeof RoleEnum.capitalist,
	companyId: Company['id'],
	workers: CompanyWorker['id'][],
) {
	if (!companyId) return ['inMarket'];
	const action = game.data.roles[role].basicActions.buildCompany;
	return [...(action.condition?.() ?? []), ...(action.validateInput?.({ companyId, workers }) ?? [])]
		.filter(([, valid]) => !valid)
		.map(([message]) => message);
}

function buildIssueLabel(issue: string) {
	return (
		(
			{
				hasSpace: 'No board space',
				hasMarket: 'Market empty',
				inMarket: 'Not in market',
				workersExist: 'Workers missing',
				workersFit: 'Workers do not fit',
				middleClassRequiredWorkers: 'Needs Middle workers',
				workingEmployeeUnemployed: 'Employee must be unemployed',
				singleWorkerClass: 'Choose one class',
				buildWorkersUnemployed: 'Workers must be unemployed',
				unskilledWorkerPriority: 'Use unskilled first',
			} satisfies Record<string, string>
		)[issue] ?? issue
	);
}

const CompanyActions: React.FC<{
	role: typeof RoleEnum.middleClass | typeof RoleEnum.capitalist;
	safe: (fn: () => void) => void;
}> = ({ role, safe }) => {
	const { game, performTurnAction } = useGameController();
	const market = game.data.roles[role].data.companyMarket;
	const companies = game.data.roles[role].data.companies;
	const [buildId, setBuildId] = React.useState(market[0] ?? '');
	const [sellId, setSellId] = React.useState(companies[0]?.id ?? '');
	const [buildWorkerRole, setBuildWorkerRole] = React.useState<WorkingMiddleRole>(RoleEnum.workingClass);
	const [includeEmployee, setIncludeEmployee] = React.useState(true);
	const buildDef = buildId ? game.getCompanyDefinition(buildId) : null;

	React.useEffect(() => {
		setBuildId(market[0] ?? '');
		setSellId(companies[0]?.id ?? '');
	}, [game.data.turn, market.length, companies.length]);

	const autofillWorkers = () => {
		if (!buildId) return [];
		if (role === RoleEnum.middleClass) {
			const requiredWorkers = autofillBuildWorkersForRole(
				game,
				buildId,
				RoleEnum.middleClass,
				getAssignableWorkers(game, RoleEnum.middleClass),
			);
			if (!includeEmployee) return requiredWorkers;
			return [...requiredWorkers, ...autofillMiddleClassEmployee(game, buildId, requiredWorkers)];
		}
		if (!game.data.roles[buildWorkerRole].active) {
			return [];
		}
		return autofillBuildWorkersForRole(
			game,
			buildId,
			buildWorkerRole,
			getUnemployedWorkers(game, buildWorkerRole).filter(worker => !worker.committed),
		);
	};
	const buildWorkers = autofillWorkers();
	const buildIssues = validateBuildPlan(game, role, buildId, buildWorkers);
	const canBuild = !!buildId && buildIssues.length === 0;
	const selectedBuildWorkers = buildWorkers.map(workerId => game.getWorkerById(workerId).worker);
	const capitalistWorkerRoles = ([RoleEnum.workingClass, RoleEnum.middleClass] as const).filter(
		workerRole => game.data.roles[workerRole].active,
	);

	return (
		<ActionSection>
			<SectionTitle>Companies</SectionTitle>
			<CompanyMarketRefresh role={role} safe={safe} />
			<FormRow>
				<select value={buildId} onChange={event => setBuildId(event.target.value)}>
					{market.map(id => (
						<option key={id} value={id}>
							{game.getCompanyDefinition(id).name}
						</option>
					))}
				</select>
				<button
					type='button'
					disabled={!canBuild}
					onClick={() =>
						safe(() =>
							performTurnAction(
								`${role}:buildCompany` as any,
								{ companyId: buildId, workers: buildWorkers } as any,
								'Build company',
							),
						)
					}
				>
					Build
				</button>
			</FormRow>
			{buildDef ? (
				<BuildPlan data-ready={canBuild}>
					<BuildPlanHeader>
						<strong>{buildDef.name}</strong>
						<span>Cost {buildDef.cost}</span>
					</BuildPlanHeader>
					{role === RoleEnum.capitalist && capitalistWorkerRoles.length > 1 ? (
						<BuildRolePicker>
							{capitalistWorkerRoles.map(workerRole => (
								<button
									key={workerRole}
									type='button'
									data-selected={buildWorkerRole === workerRole}
									onClick={() => setBuildWorkerRole(workerRole)}
								>
									<RoleIcon role={workerRole} size={0.78} />
									{roleLabels[workerRole]}
								</button>
							))}
						</BuildRolePicker>
					) : null}
					{role === RoleEnum.middleClass && buildHasOptionalWorkingEmployee(buildDef) ? (
						<label>
							<input
								type='checkbox'
								checked={includeEmployee}
								onChange={event => setIncludeEmployee(event.target.checked)}
							/>
							Working employee
						</label>
					) : null}
					<BuildSlotRow>
						{buildDef.workers.map((slot, index) => (
							<BuildSlot key={`${slot.type}:${index}`} data-optional={slot.optional}>
								<AnyWorkerIcon type={slot.type} height={0.72} />
								<span>{slot.roles.map(slotRole => roleLabels[slotRole]).join('/')}</span>
							</BuildSlot>
						))}
					</BuildSlotRow>
					<BuildWorkerRow>
						{selectedBuildWorkers.length ? (
							selectedBuildWorkers.map(worker => (
								<BuildWorkerChip key={worker.id} role={worker.role}>
									<WorkerIcon role={worker.role} type={worker.type} height={0.82} />
									<span>#{worker.id}</span>
								</BuildWorkerChip>
							))
						) : (
							<BuildPlanIssue>No workers</BuildPlanIssue>
						)}
					</BuildWorkerRow>
					{buildIssues.length ? <BuildPlanIssue>{buildIssueLabel(buildIssues[0])}</BuildPlanIssue> : null}
				</BuildPlan>
			) : null}
			<FormRow>
				<select value={sellId} onChange={event => setSellId(event.target.value)}>
					{companies.map(company => (
						<option key={company.id} value={company.id}>
							{game.getCompanyDefinition(company.id).name}
						</option>
					))}
				</select>
				<button
					type='button'
					disabled={!sellId}
					onClick={() => safe(() => performTurnAction(`${role}:sellCompany` as any, sellId as any))}
				>
					Sell
				</button>
			</FormRow>
			{role === RoleEnum.middleClass ? (
				<ButtonRow>
					<button
						type='button'
						disabled={!sellId}
						onClick={() => safe(() => performTurnAction('middleClass:extraShift', sellId as any))}
					>
						Extra Shift
					</button>
				</ButtonRow>
			) : null}
		</ActionSection>
	);
};

const CompanyMarketRefresh: React.FC<{
	role: typeof RoleEnum.middleClass | typeof RoleEnum.capitalist;
	safe: (fn: () => void) => void;
}> = ({ role, safe }) => {
	const { game, refreshCompanyMarket } = useGameController();
	const market = game.data.roles[role].data.companyMarket;
	const enabled = game.data.roles[role].data.marketRefreshAvailable;
	const [selected, setSelected] = React.useState<Record<string, boolean>>({});
	React.useEffect(() => {
		setSelected(current => Object.fromEntries(market.map(id => [id, !!current[id]])));
	}, [market.join(':')]);
	if (!enabled || !market.length) return null;
	const discardIds = market.filter(id => selected[id]);
	return (
		<MarketRefreshPanel>
			<MarketRefreshGrid>
				{market.map(id => {
					const def = game.getCompanyDefinition(id);
					return (
						<button
							key={id}
							type='button'
							data-selected={!!selected[id]}
							onClick={() => setSelected(current => ({ ...current, [id]: !current[id] }))}
						>
							<strong>{def.name}</strong>
							<span>{resourceLabels[def.industry]}</span>
						</button>
					);
				})}
			</MarketRefreshGrid>
			<ButtonRow>
				<button type='button' onClick={() => safe(() => refreshCompanyMarket(role, discardIds))}>
					{discardIds.length ? `Refresh ${discardIds.length}` : 'Keep Market'}
				</button>
			</ButtonRow>
		</MarketRefreshPanel>
	);
};

const PriceWageActions: React.FC<{
	role: typeof RoleEnum.middleClass | typeof RoleEnum.capitalist;
	safe: (fn: () => void) => void;
}> = ({ role, safe }) => {
	const { game, performTurnAction } = useGameController();
	const [resource, setResource] = React.useState<TradeableResource>(ResourceEnum.food);
	const [price, setPrice] = React.useState<PolicyValue>(1);
	const [companyId, setCompanyId] = React.useState(game.data.roles[role].data.companies[0]?.id ?? '');
	const [wage, setWage] = React.useState<WageId>(game.getWageId());

	return (
		<ActionSection>
			<SectionTitle>Prices & Wages</SectionTitle>
			<FormRow>
				<select value={resource} onChange={event => setResource(event.target.value as TradeableResource)}>
					{tradeableResources.map(item => (
						<option key={item} value={item}>
							{resourceLabels[item]}
						</option>
					))}
				</select>
				<select value={price} onChange={event => setPrice(Number(event.target.value) as PolicyValue)}>
					<option value={0}>Low</option>
					<option value={1}>Mid</option>
					<option value={2}>High</option>
				</select>
				<button
					type='button'
					onClick={() =>
						safe(() => performTurnAction(`${role}:adjustPrices` as any, { [resource]: price } as any, 'Adjust price'))
					}
				>
					Set
				</button>
			</FormRow>
			<FormRow>
				<select value={companyId} onChange={event => setCompanyId(event.target.value)}>
					{game.data.roles[role].data.companies.map(company => (
						<option key={company.id} value={company.id}>
							{game.getCompanyDefinition(company.id).name}
						</option>
					))}
				</select>
				<select value={wage} onChange={event => setWage(event.target.value as WageId)}>
					{(['l1', 'l2', 'l3'] as const).map(item => (
						<option key={item} value={item}>
							{wageLabels[item]}
						</option>
					))}
				</select>
				<button
					type='button'
					onClick={() =>
						safe(() => performTurnAction(`${role}:adjustWages` as any, [{ companyId, wages: wage }] as any))
					}
				>
					Wage
				</button>
			</FormRow>
		</ActionSection>
	);
};

const ForeignMarketAction: React.FC<{ role: RoleName; safe: (fn: () => void) => void }> = ({ role, safe }) => {
	const { game, performTurnAction } = useGameController();
	const rows = exportAnalytics(game);
	const [selection, setSelection] = React.useState<Record<string, boolean>>({});
	const selectedTotals = Object.fromEntries(
		tradeableResources.map(resource => [
			resource,
			rows.filter(row => row.resource === resource && selection[row.key]).reduce((sum, row) => sum + row.resources, 0),
		]),
	) as Record<TradeableResource, number>;
	const payload = Object.fromEntries(
		tradeableResources.map(resource => [resource, [!!selection[`${resource}:0`], !!selection[`${resource}:1`]]]),
	);
	const canSell = Object.values(selection).some(Boolean);
	return (
		<ActionSection>
			<SectionTitle>Foreign Market</SectionTitle>
			<TransactionPicker>
				{rows.map(row => {
					const selected = !!selection[row.key];
					const available = getForeignMarketSaleAvailable(game, role, row.resource);
					const disabled = !selected && selectedTotals[row.resource] + row.resources > available;
					return (
						<button
							key={row.key}
							type='button'
							data-selected={selected}
							disabled={disabled}
							onClick={() => setSelection(current => ({ ...current, [row.key]: !current[row.key] }))}
						>
							<ResourceIcon name={row.resource} height={0.9} />
							<span>
								{row.resources}
								{'->'}
								{row.money}
							</span>
							<small>
								#{row.rank} · have {available}
							</small>
						</button>
					);
				})}
			</TransactionPicker>
			<ButtonRow>
				<button
					type='button'
					disabled={!canSell}
					onClick={() => safe(() => performTurnAction(`${role}:sellToForeignMarket` as any, payload as any))}
				>
					Sell Selected
				</button>
			</ButtonRow>
		</ActionSection>
	);
};

function getForeignMarketSaleAvailable(
	game: ReturnType<typeof useGameController>['game'],
	role: RoleName,
	resource: TradeableResource,
) {
	if (role === RoleEnum.middleClass) return game.data.roles.middleClass.data.producedResources[resource].value;
	if (role === RoleEnum.capitalist || role === RoleEnum.state)
		return game.data.roles[role].data.resources[resource].value;
	return 0;
}

const CapitalistActions: React.FC<{ safe: (fn: () => void) => void }> = ({ safe }) => {
	const { game, performTurnAction } = useGameController();
	const deals = game.data.board.businessDealCards;
	const [dealId, setDealId] = React.useState(deals[0] ?? '');
	const selectedDeal = dealId ? game.data.board.decks.businessDealDeck.getOriginalCard(dealId, { safe: true }) : null;
	const [dealSplit, setDealSplit] = React.useState({
		storageFood: 0,
		storageLuxury: 0,
		freeTradeZoneFood: 0,
		freeTradeZoneLuxury: 0,
	});
	const [storage, setStorage] = React.useState<TradeableResource>(ResourceEnum.food);
	const [bonusCompany, setBonusCompany] = React.useState(game.data.roles.capitalist.data.companies[0]?.id ?? '');
	const dealStorageGoods = dealSplit.storageFood + dealSplit.storageLuxury;
	const dealTariff =
		selectedDeal && dealStorageGoods
			? game.data.board.policies.foreignTrade === 0
				? selectedDeal.tariffs[0]
				: game.data.board.policies.foreignTrade === 1
					? selectedDeal.tariffs[1]
					: 0
			: 0;
	const selectedDealFood = selectedDeal?.goods.food ?? 0;
	const selectedDealLuxury = selectedDeal?.goods.luxury ?? 0;
	const dealFoodTotal = dealSplit.storageFood + dealSplit.freeTradeZoneFood;
	const dealLuxuryTotal = dealSplit.storageLuxury + dealSplit.freeTradeZoneLuxury;
	const canMakeDeal =
		!!selectedDeal &&
		dealFoodTotal <= selectedDealFood &&
		dealLuxuryTotal <= selectedDealLuxury &&
		dealFoodTotal + dealLuxuryTotal > 0;

	React.useEffect(() => {
		if (!deals.includes(dealId)) setDealId(deals[0] ?? '');
	}, [dealId, deals]);

	React.useEffect(() => {
		if (!selectedDeal) {
			setDealSplit({ storageFood: 0, storageLuxury: 0, freeTradeZoneFood: 0, freeTradeZoneLuxury: 0 });
			return;
		}
		setDealSplit({
			storageFood: selectedDeal.goods.food ?? 0,
			storageLuxury: selectedDeal.goods.luxury ?? 0,
			freeTradeZoneFood: 0,
			freeTradeZoneLuxury: 0,
		});
	}, [dealId, selectedDealFood, selectedDealLuxury]);

	const setDealAmount = (key: keyof typeof dealSplit, max: number, raw: number) => {
		setDealSplit(current => ({ ...current, [key]: Math.min(Math.max(0, Math.floor(raw || 0)), max) }));
	};

	return (
		<ActionSection>
			<SectionTitle>Capital</SectionTitle>
			<FormRow>
				<select value={dealId} onChange={event => setDealId(event.target.value)}>
					{deals.map(id => (
						<option key={id} value={id}>
							{game.data.board.decks.businessDealDeck.getOriginalCard(id).name}
						</option>
					))}
				</select>
				<button
					type='button'
					disabled={!canMakeDeal}
					onClick={() => {
						safe(() =>
							performTurnAction(
								'capitalist:makeBusinessDeal',
								{
									id: dealId,
									storage: { food: dealSplit.storageFood, luxury: dealSplit.storageLuxury },
									freeTradeZone: {
										food: dealSplit.freeTradeZoneFood,
										luxury: dealSplit.freeTradeZoneLuxury,
									},
								},
								'Business deal',
							),
						);
					}}
				>
					Deal
				</button>
			</FormRow>
			{selectedDeal ? (
				<DealSplitGrid>
					<small>
						Cost {selectedDeal.cost} + tariff {dealTariff}
					</small>
					<DealSplitRow>
						<span>Food {selectedDealFood}</span>
						<input
							type='number'
							min={0}
							max={selectedDealFood}
							value={dealSplit.storageFood}
							onChange={event => setDealAmount('storageFood', selectedDealFood, Number(event.target.value))}
						/>
						<input
							type='number'
							min={0}
							max={selectedDealFood}
							value={dealSplit.freeTradeZoneFood}
							onChange={event => setDealAmount('freeTradeZoneFood', selectedDealFood, Number(event.target.value))}
						/>
					</DealSplitRow>
					<DealSplitRow>
						<span>Luxury {selectedDealLuxury}</span>
						<input
							type='number'
							min={0}
							max={selectedDealLuxury}
							value={dealSplit.storageLuxury}
							onChange={event => setDealAmount('storageLuxury', selectedDealLuxury, Number(event.target.value))}
						/>
						<input
							type='number'
							min={0}
							max={selectedDealLuxury}
							value={dealSplit.freeTradeZoneLuxury}
							onChange={event => setDealAmount('freeTradeZoneLuxury', selectedDealLuxury, Number(event.target.value))}
						/>
					</DealSplitRow>
					<DealSplitLegend>
						<span>Storage</span>
						<span>FTZ</span>
					</DealSplitLegend>
				</DealSplitGrid>
			) : null}
			<ButtonRow>
				<button type='button' onClick={() => safe(() => performTurnAction('capitalist:lobby'))}>
					Lobby
				</button>
				<button type='button' onClick={() => safe(() => performTurnAction('capitalist:payLoan'))}>
					Pay Loan
				</button>
			</ButtonRow>
			<FormRow>
				<select value={storage} onChange={event => setStorage(event.target.value as TradeableResource)}>
					{tradeableResources.map(item => (
						<option key={item} value={item}>
							{resourceLabels[item]}
						</option>
					))}
				</select>
				<button type='button' onClick={() => safe(() => performTurnAction('capitalist:buyStorage', storage))}>
					Buy Storage
				</button>
			</FormRow>
			<FormRow>
				<select value={bonusCompany} onChange={event => setBonusCompany(event.target.value)}>
					{game.data.roles.capitalist.data.companies.map(company => (
						<option key={company.id} value={company.id}>
							{game.getCompanyDefinition(company.id).name}
						</option>
					))}
				</select>
				<button
					type='button'
					disabled={!bonusCompany}
					onClick={() => safe(() => performTurnAction('capitalist:giveBonus', bonusCompany))}
				>
					Bonus
				</button>
			</FormRow>
		</ActionSection>
	);
};

const WorkingClassActions: React.FC<{ safe: (fn: () => void) => void }> = ({ safe }) => {
	const { game, performTurnAction } = useGameController();
	const workingClass = game.data.roles.workingClass;
	const strikeTargets = ownerRoles
		.flatMap(role => game.data.roles[role].data.companies)
		.filter(company => canStrikeCompany(game, company));
	const [companyId, setCompanyId] = React.useState(strikeTargets[0]?.id ?? '');
	const canDemonstrate = !workingClass.data.demonstration && workingClass.canDemonstrate();
	React.useEffect(() => {
		if (!strikeTargets.some(company => company.id === companyId)) setCompanyId(strikeTargets[0]?.id ?? '');
	}, [companyId, strikeTargets]);
	return (
		<ActionSection>
			<SectionTitle>Labor Pressure</SectionTitle>
			<FormRow>
				<select value={companyId} onChange={event => setCompanyId(event.target.value)}>
					{strikeTargets.map(company => (
						<option key={company.id} value={company.id}>
							{game.getCompanyDefinition(company.id).name}
						</option>
					))}
				</select>
				<button
					type='button'
					disabled={!companyId || workingClass.data.strikeTokens <= 0}
					onClick={() => safe(() => performTurnAction('workingClass:strike', [companyId]))}
				>
					Strike
				</button>
			</FormRow>
			<ButtonRow>
				<button
					type='button'
					disabled={!canDemonstrate}
					onClick={() => safe(() => performTurnAction('workingClass:demonstration'))}
				>
					{workingClass.data.demonstration ? 'Active' : 'Demonstrate'}
				</button>
			</ButtonRow>
		</ActionSection>
	);
};

function canStrikeCompany(game: ReturnType<typeof useGameController>['game'], company: Company) {
	if (company.strike || company.wages === 'l3') return false;
	const { roleName } = game.getCompanyById(company.id);
	if (roleName === RoleEnum.state && !game.data.roles.state.active) return false;
	if (!company.workers.some(workerId => game.getWorkerById(workerId).roleName === RoleEnum.workingClass)) return false;
	return company.workers.every(workerId => !game.getWorkerById(workerId).worker.committed);
}

const StateActions: React.FC<{ safe: (fn: () => void) => void }> = ({ safe }) => {
	const { game, performEventAction, performTurnAction } = useGameController();
	const events = game.data.roles.state.data.eventCards.map(id => ({
		id,
		card: game.data.roles.state.data.eventDeck.getOriginalCard(id),
	}));
	const [eventId, setEventId] = React.useState(events[0]?.id ?? '');
	const [target, setTarget] = React.useState(RoleEnum.workingClass);
	const [influence, setInfluence] = React.useState(1);
	React.useEffect(() => {
		if (!events.some(event => event.id === eventId)) setEventId(events[0]?.id ?? '');
	}, [eventId, events]);
	return (
		<ActionSection>
			<SectionTitle>State</SectionTitle>
			<FormRow>
				<select value={eventId} onChange={event => setEventId(event.target.value)}>
					{events.map(event => (
						<option key={event.id} value={event.id}>
							{event.card.name}
						</option>
					))}
				</select>
				<button type='button' disabled={!eventId} onClick={() => safe(() => performEventAction(eventId))}>
					Event
				</button>
			</FormRow>
			<FormRow>
				<select value={target} onChange={event => setTarget(event.target.value as typeof RoleEnum.workingClass)}>
					{[RoleEnum.workingClass, RoleEnum.middleClass, RoleEnum.capitalist].map(role => (
						<option key={role} value={role}>
							{roleLabels[role]}
						</option>
					))}
				</select>
				<button type='button' onClick={() => safe(() => performTurnAction('state:meetWithPartyMps', target))}>
					Meet MPs
				</button>
			</FormRow>
			<FormRow>
				<input
					value={influence}
					min={0}
					max={3}
					type='number'
					onChange={event => setInfluence(Number(event.target.value))}
				/>
				<button type='button' onClick={() => safe(() => performTurnAction('state:campaign', influence))}>
					Campaign
				</button>
			</FormRow>
			<ButtonRow>
				<button
					type='button'
					onClick={() => safe(() => performTurnAction('state:extraTax', [RoleEnum.workingClass, RoleEnum.capitalist]))}
				>
					Extra Tax
				</button>
				<button type='button' onClick={() => safe(() => performTurnAction('state:payLoan'))}>
					Pay Loan
				</button>
			</ButtonRow>
		</ActionSection>
	);
};

const ElectionsPanel: React.FC = () => {
	const { game, resolveElections } = useGameController();
	const proposals = Object.entries(game.data.board.policyProposals).filter(([, proposal]) => proposal);
	const [votes, setVotes] = React.useState<Record<string, Record<string, boolean>>>({});
	const [influence, setInfluence] = React.useState<Record<string, Record<string, number>>>({});

	if (game.data.phase !== GamePhaseEnum.elections || proposals.length === 0) return null;

	const toggle = (policy: string, role: RoleName) => {
		setVotes(current => ({
			...current,
			[policy]: {
				...current[policy],
				[role]: !(current[policy]?.[role] ?? game.data.board.policyProposals[policy as PolicyName]?.role === role),
			},
		}));
	};

	return (
		<ElectionPanel>
			<PanelTitle>Elections</PanelTitle>
			<PanelSubtitle>Draws 5 cubes per proposal, then applies influence.</PanelSubtitle>
			{proposals.map(([policy, proposal]) => (
				<ElectionCard key={policy}>
					<strong>
						{policyLabels[policy as PolicyName]} {'->'} {'ABC'[proposal!.value]}
					</strong>
					{game.activeRoleNames.map(role => (
						<ElectionVote key={role}>
							<label>
								<input
									type='checkbox'
									checked={votes[policy]?.[role] ?? proposal!.role === role}
									onChange={() => toggle(policy, role)}
								/>
								{roleLabels[role]}
							</label>
							<input
								type='number'
								min={0}
								value={influence[policy]?.[role] ?? 0}
								onChange={event =>
									setInfluence(current => ({
										...current,
										[policy]: { ...current[policy], [role]: Number(event.target.value) },
									}))
								}
							/>
						</ElectionVote>
					))}
				</ElectionCard>
			))}
			<PrimaryButton
				type='button'
				onClick={() => {
					const input = Object.fromEntries(
						proposals.map(([policy, proposal]) => [
							policy,
							{
								preferences: Object.fromEntries(
									game.activeRoleNames.map(role => [role, votes[policy]?.[role] ?? proposal!.role === role]),
								),
								influence: influence[policy] ?? {},
							},
						]),
					);
					resolveElections(input as any);
				}}
			>
				Resolve Elections
			</PrimaryButton>
		</ElectionPanel>
	);
};

const ManualAdjustmentPanel: React.FC = () => {
	const { game, manualAdjust } = useGameController();
	const [role, setRole] = React.useState<RoleName>(game.activeRoleNames[0]);
	const [resource, setResource] = React.useState<Resource>(ResourceEnum.money);
	const [amount, setAmount] = React.useState(1);
	const [score, setScore] = React.useState(0);
	return (
		<Panel>
			<PanelTitle>Fast Fix</PanelTitle>
			<PanelSubtitle>For card effects that need table judgement.</PanelSubtitle>
			<FormRow>
				<select value={role} onChange={event => setRole(event.target.value as RoleName)}>
					{game.activeRoleNames.map(item => (
						<option key={item} value={item}>
							{roleLabels[item]}
						</option>
					))}
				</select>
				<select value={resource} onChange={event => setResource(event.target.value as Resource)}>
					{allResources.map(item => (
						<option key={item} value={item}>
							{resourceLabels[item]}
						</option>
					))}
				</select>
				<input value={amount} type='number' onChange={event => setAmount(Number(event.target.value))} />
				<button type='button' onClick={() => manualAdjust({ role, resource, amount })}>
					Apply
				</button>
			</FormRow>
			<FormRow>
				<input value={score} type='number' onChange={event => setScore(Number(event.target.value))} />
				<button type='button' onClick={() => manualAdjust({ role, score, amount: 0 })}>
					VP
				</button>
			</FormRow>
		</Panel>
	);
};

const ActionLogPanel: React.FC = () => {
	const { actionLog, sessionId, apiError } = useGameController();
	return (
		<LogPanel>
			<PanelHeader>
				<div>
					<PanelTitle>Action Log</PanelTitle>
					<PanelSubtitle>
						{sessionId ? `Server session ${sessionId.slice(0, 8)}` : 'Starting server session'}
					</PanelSubtitle>
				</div>
				<LogCount>{actionLog.length}</LogCount>
			</PanelHeader>
			{apiError ? <ErrorText>{apiError}</ErrorText> : null}
			<LogList>
				{actionLog
					.toReversed()
					.slice(0, 18)
					.map((action, index) => (
						<LogItem key={`${action.id}:${action.at}:${index}`}>
							<span>{action.id}</span>
							<div>
								<strong>{action.label}</strong>
								<small>{action.role ? roleLabels[action.role as RoleName] : action.type}</small>
							</div>
						</LogItem>
					))}
			</LogList>
		</LogPanel>
	);
};

const TableMenuPanel: React.FC<{ phaseEventCount: number; onShowReview: () => void }> = ({
	phaseEventCount,
	onShowReview,
}) => {
	const { actionLog } = useGameController();
	const [open, setOpen] = React.useState(false);
	return (
		<MenuRoot>
			<MenuButtons>
				<button type='button' onClick={() => setOpen(current => !current)}>
					Menu
				</button>
				<button type='button' disabled={!phaseEventCount} onClick={onShowReview}>
					Review
				</button>
			</MenuButtons>
			<MenuCount>{actionLog.length}</MenuCount>
			{open ? (
				<MenuOverlay>
					<ActionLogPanel />
				</MenuOverlay>
			) : null}
		</MenuRoot>
	);
};

const PersistentHandDock: React.FC<{
	role: RoleName | null;
	canPlay: boolean;
	onHover: (card: ActionCard) => void;
	onLeave: () => void;
}> = ({ role, canPlay, onHover, onLeave }) => {
	const controller = useGameController();
	const [error, setError] = React.useState<string | null>(null);
	if (!role) return null;
	return (
		<HandDock>
			<HandDockLabel role={role}>
				<RoleIcon role={role} size={1.05} />
				<span>{roleLabels[role]}</span>
				<small>{canPlay ? 'Playable' : 'View only'}</small>
			</HandDockLabel>
			<CardHand
				role={role}
				canPlay={canPlay}
				onHover={onHover}
				onLeave={onLeave}
				onPlay={cardId => {
					try {
						controller.playCard(cardId);
						setError(null);
					} catch (e) {
						setError(e instanceof Error ? e.message : String(e));
					}
				}}
			/>
			{error ? <HandError>{error}</HandError> : null}
		</HandDock>
	);
};

const CardZoomOverlay: React.FC<{ card: ActionCard | null; open: boolean }> = ({ card, open }) => {
	if (!card) return null;
	const image = assetUrl(card.frontImage);
	return open ? (
		<CardZoomRoot>
			{image ? <img src={image} alt='' /> : null}
			<div>
				<strong>{_.startCase(card.name.toLowerCase())}</strong>
				<span>{describeCardRequirements(card)}</span>
				<small>{describeCardEffects(card)}</small>
			</div>
		</CardZoomRoot>
	) : null;
};

type PlayedCardPreview = {
	key: string;
	name: string;
	role: RoleName;
	label: string;
	image: string | null;
};

const PlayedCardFlash: React.FC<{ actionLog: LoggedAction[] }> = ({ actionLog }) => {
	const { game } = useGameController();
	const latest = React.useMemo(() => latestPlayedCard(actionLog, game), [actionLog, game]);
	const initialized = React.useRef(false);
	const seenKey = React.useRef<string | null>(null);
	const [flash, setFlash] = React.useState<PlayedCardPreview | null>(null);

	React.useEffect(() => {
		if (!latest) return;
		if (!initialized.current) {
			initialized.current = true;
			seenKey.current = latest.key;
			return;
		}
		if (latest.key === seenKey.current) return;
		seenKey.current = latest.key;
		setFlash(latest);
		const timer = window.setTimeout(() => {
			setFlash(current => (current?.key === latest.key ? null : current));
		}, 1500);
		return () => window.clearTimeout(timer);
	}, [latest]);

	if (!flash) return null;
	return (
		<PlayedCardRoot key={flash.key} role={flash.role}>
			{flash.image ? <img src={flash.image} alt='' /> : <RoleIcon role={flash.role} size={3.2} />}
			<div>
				<span>{roleLabels[flash.role]}</span>
				<strong>{flash.name}</strong>
				<small>{flash.label}</small>
			</div>
		</PlayedCardRoot>
	);
};

function latestPlayedCard(actionLog: LoggedAction[], game: ReturnType<typeof useGameController>['game']) {
	for (const action of actionLog.toReversed()) {
		if (action.type.endsWith(':playCard') && isRoleName(action.role)) {
			const cardId = playedCardId(action.payload);
			const card = cardId ? actionCardsByRole[action.role].find(item => item.id === cardId) : null;
			if (!card) continue;
			return {
				key: `${action.id}:${card.id}`,
				name: card.name,
				role: action.role,
				label: action.label,
				image: assetUrl(card.frontImage),
			} satisfies PlayedCardPreview;
		}
		if (action.type === 'state:eventAction') {
			const cardId = playedCardId(action.payload);
			const card = cardId ? game.data.roles.state.data.eventDeck.getOriginalCard(cardId, { safe: true }) : null;
			if (!card) continue;
			return {
				key: `${action.id}:${card.id}`,
				name: card.name,
				role: RoleEnum.state,
				label: action.label,
				image: assetUrl(card.frontImage),
			} satisfies PlayedCardPreview;
		}
	}
	return null;
}

function playedCardId(payload: unknown) {
	if (!payload || typeof payload !== 'object') return null;
	const cardId = (payload as { cardId?: unknown }).cardId;
	return typeof cardId === 'string' ? cardId : null;
}

type WorkerMovementSnapshot = {
	id: CompanyWorker['id'];
	role: WorkingMiddleRole;
	type: CompanyWorkerType;
	company: Company['id'] | null;
	union: boolean;
	committed: boolean;
};

type WorkerMovement = {
	key: string;
	kind: 'company' | 'pool' | 'union' | 'released';
	worker: WorkerMovementSnapshot;
	title: string;
	detail: string;
};

const WorkerMovementFlash: React.FC<{ actionLog: LoggedAction[] }> = ({ actionLog }) => {
	const { game, version } = useGameController();
	const snapshot = React.useMemo(() => collectWorkerMovementSnapshot(game), [game, version]);
	const latestAction = actionLog.at(-1);
	const latestActionKey = latestAction ? `${latestAction.id}:${latestAction.type}` : 'none';
	const previous = React.useRef<Map<number, WorkerMovementSnapshot> | null>(null);
	const sequence = React.useRef(0);
	const timers = React.useRef<number[]>([]);
	const [movements, setMovements] = React.useState<WorkerMovement[]>([]);

	React.useEffect(() => {
		return () => {
			for (const timer of timers.current) window.clearTimeout(timer);
		};
	}, []);

	React.useEffect(() => {
		const previousSnapshot = previous.current;
		previous.current = snapshot;
		if (!previousSnapshot) return;
		const next = createWorkerMovements(game, previousSnapshot, snapshot, latestAction).map(movement => ({
			...movement,
			key: `${++sequence.current}:${movement.worker.id}:${movement.kind}`,
		}));
		if (!next.length) return;
		setMovements(current => [...current, ...next].slice(-8));
		const keys = new Set(next.map(movement => movement.key));
		const timer = window.setTimeout(() => {
			setMovements(current => current.filter(movement => !keys.has(movement.key)));
		}, 2600);
		timers.current.push(timer);
	}, [game, latestAction, latestActionKey, snapshot]);

	if (!movements.length) return null;
	return (
		<WorkerMovementRoot data-testid='worker-movement-flash'>
			{movements.map((movement, index) => (
				<WorkerMovementToast
					key={movement.key}
					role={movement.worker.role}
					type={movement.worker.type}
					data-kind={movement.kind}
					style={{ '--i': index } as React.CSSProperties}
				>
					<WorkerMovementToken role={movement.worker.role} type={movement.worker.type} data-kind={movement.kind}>
						<WorkerIcon role={movement.worker.role} type={movement.worker.type} height={1.05} />
					</WorkerMovementToken>
					<div>
						<span>{movement.title}</span>
						<strong>{movement.detail}</strong>
					</div>
				</WorkerMovementToast>
			))}
		</WorkerMovementRoot>
	);
};

function collectWorkerMovementSnapshot(game: ReturnType<typeof useGameController>['game']) {
	const workers = new Map<number, WorkerMovementSnapshot>();
	for (const role of workerMovementRoles) {
		if (!game.activeRoleNames.includes(role)) continue;
		for (const worker of game.data.roles[role].data.workers) {
			workers.set(worker.id, {
				id: worker.id,
				role,
				type: worker.type,
				company: worker.company ?? null,
				union: !!worker.union,
				committed: !!worker.committed,
			});
		}
	}
	return workers;
}

function createWorkerMovements(
	game: ReturnType<typeof useGameController>['game'],
	before: Map<number, WorkerMovementSnapshot>,
	after: Map<number, WorkerMovementSnapshot>,
	latestAction: LoggedAction | undefined,
) {
	const setupRound = latestAction?.type === 'game:roundStart';
	const movements: Omit<WorkerMovement, 'key'>[] = [];
	for (const worker of after.values()) {
		const previousWorker = before.get(worker.id);
		if (!previousWorker) {
			const destination = worker.company
				? companyMovementName(game, worker.company)
				: worker.union
					? 'trade union'
					: 'workpool';
			movements.push({
				kind: worker.company ? 'company' : worker.union ? 'union' : 'pool',
				worker,
				title: setupRound ? 'Immigration / setup' : 'New worker',
				detail: `${roleLabels[worker.role]} ${workerTypeLabel(worker.type)} -> ${destination}`,
			});
			continue;
		}
		if (previousWorker.company !== worker.company || previousWorker.union !== worker.union) {
			if (worker.company) {
				movements.push({
					kind: 'company',
					worker,
					title: 'Worker assigned',
					detail: `${roleLabels[worker.role]} ${workerTypeLabel(worker.type)} -> ${companyMovementName(game, worker.company)}`,
				});
			} else if (worker.union) {
				movements.push({
					kind: 'union',
					worker,
					title: 'Union ready',
					detail: `${roleLabels[worker.role]} ${workerTypeLabel(worker.type)} -> trade union`,
				});
			} else if (previousWorker.company || previousWorker.union) {
				movements.push({
					kind: 'released',
					worker,
					title: 'Worker returned',
					detail: `${roleLabels[worker.role]} ${workerTypeLabel(worker.type)} -> workpool`,
				});
			}
			continue;
		}
		if (previousWorker.type !== worker.type && !worker.company && !worker.union) {
			movements.push({
				kind: 'pool',
				worker,
				title: 'Worker trained',
				detail: `${roleLabels[worker.role]} ${workerTypeLabel(previousWorker.type)} -> ${workerTypeLabel(worker.type)}`,
			});
		}
	}
	return movements.slice(0, 8);
}

function companyMovementName(game: ReturnType<typeof useGameController>['game'], companyId: Company['id']) {
	return game.getCompanyDefinition(companyId).name;
}

const PhaseReviewPanel: React.FC<{ events: PhaseEvent[]; open: boolean; onClose: () => void }> = ({
	events,
	open,
	onClose,
}) => {
	const visibleEvents = React.useMemo(() => events.slice(-18), [events]);
	const latest = visibleEvents.at(-1);
	const latestId = latest?.id ?? 0;
	const [activeIndex, setActiveIndex] = React.useState(0);
	const [autoPlay, setAutoPlay] = React.useState(true);

	React.useEffect(() => {
		if (!open || !visibleEvents.length) return;
		setActiveIndex(0);
		setAutoPlay(true);
	}, [latestId, open, visibleEvents.length]);

	React.useEffect(() => {
		if (!open || !autoPlay || activeIndex >= visibleEvents.length - 1) return;
		const timer = window.setTimeout(() => {
			setActiveIndex(current => Math.min(current + 1, visibleEvents.length - 1));
		}, 1250);
		return () => window.clearTimeout(timer);
	}, [activeIndex, autoPlay, latestId, open, visibleEvents.length]);

	if (!open || !visibleEvents.length || !latest) return null;
	const boundedIndex = _.clamp(activeIndex, 0, visibleEvents.length - 1);
	const active = visibleEvents[boundedIndex] ?? latest;
	const moveStep = (delta: number) => {
		setAutoPlay(false);
		setActiveIndex(current => _.clamp(current + delta, 0, visibleEvents.length - 1));
	};
	return (
		<PhaseReviewRoot data-testid='phase-review'>
			<PanelHeader>
				<div>
					<PanelTitle>Phase Review</PanelTitle>
					<PanelSubtitle>
						Round {latest.round} - {latest.phase}
					</PanelSubtitle>
				</div>
				<button type='button' onClick={onClose}>
					Close
				</button>
			</PanelHeader>
			<PhaseReviewFocus role={active.role} data-phase={active.phase}>
				<PhaseMarker>{active.phase.slice(0, 1).toUpperCase()}</PhaseMarker>
				<div>
					<PhaseReviewTitle>
						<strong>{active.title}</strong>
						<span>R{active.round}</span>
					</PhaseReviewTitle>
					<p>{active.detail}</p>
					{active.chips?.length ? (
						<PhaseChipRow>
							{active.chips.map((chip, index) => (
								<PhaseChip key={`${active.id}:focus:${chip.label}:${index}`} data-tone={chip.tone ?? 'neutral'}>
									<span>{chip.label}</span>
									<b>{chip.value}</b>
								</PhaseChip>
							))}
						</PhaseChipRow>
					) : null}
				</div>
			</PhaseReviewFocus>
			<PhaseReviewControls>
				<button type='button' data-testid='phase-review-prev' disabled={boundedIndex <= 0} onClick={() => moveStep(-1)}>
					Prev
				</button>
				<span>
					Step {boundedIndex + 1} / {visibleEvents.length}
				</span>
				<button
					type='button'
					data-testid='phase-review-next'
					disabled={boundedIndex >= visibleEvents.length - 1}
					onClick={() => moveStep(1)}
				>
					Next
				</button>
			</PhaseReviewControls>
			<PhaseReviewList>
				{visibleEvents.map(event => (
					<PhaseReviewEvent
						key={event.id}
						role={event.role}
						data-phase={event.phase}
						data-active={event.id === active.id}
					>
						<PhaseMarker>{event.phase.slice(0, 1).toUpperCase()}</PhaseMarker>
						<div>
							<PhaseReviewTitle>
								<strong>{event.title}</strong>
								<span>R{event.round}</span>
							</PhaseReviewTitle>
							<p>{event.detail}</p>
							{event.chips?.length ? (
								<PhaseChipRow>
									{event.chips.map((chip, index) => (
										<PhaseChip key={`${event.id}:${chip.label}:${index}`} data-tone={chip.tone ?? 'neutral'}>
											<span>{chip.label}</span>
											<b>{chip.value}</b>
										</PhaseChip>
									))}
								</PhaseChipRow>
							) : null}
						</div>
					</PhaseReviewEvent>
				))}
			</PhaseReviewList>
		</PhaseReviewRoot>
	);
};

function describeCardRequirements(card: ActionCard) {
	const requirements = card.requirements
		?.map(requirement => (requirement.type === 'policy' ? requirement.policies.join(' / ') : requirement.type))
		.join(', ');
	return requirements || 'No requirement';
}

function describeCardEffects(card: ActionCard) {
	return card.stateEffects
		.slice(0, 4)
		.map(effect => {
			if ('resource' in effect && typeof effect.resource === 'string') return `${effect.action} ${effect.resource}`;
			if ('amount' in effect && typeof effect.amount === 'number') return `${effect.action} ${effect.amount}`;
			return effect.type;
		})
		.join(' - ');
}

const Root = styled.div`
	position: relative;
	width: 100vw;
	height: 100vh;
	display: grid;
	grid-template-rows: 2.8rem minmax(0, 1fr);
	gap: 0.55rem;
	overflow: hidden;
	padding: 0.55rem;
	color: ${colors.text};
	background:
		linear-gradient(rgba(${colorsRGBA.bodyBackground}, 0.92), rgba(${colorsRGBA.bodyBackground}, 0.96)),
		url('/src/assets/images/backgroundArrowPattern.svg');

	input,
	select {
		border: 1px solid rgba(255, 255, 255, 0.14);
		border-radius: 4px;
		background: rgba(0, 0, 0, 0.22);
		color: ${colors.text};
		padding: 0.34rem 0.38rem;
		font-size: 0.68rem;
	}

	button {
		border: 1px solid rgba(255, 255, 255, 0.14);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.08);
		color: ${colors.text};
		padding: 0.34rem 0.45rem;
		font-size: 0.68rem;
		font-weight: 700;
		cursor: pointer;
		transition:
			background 150ms ease,
			border-color 150ms ease;
	}

	button:hover:not(:disabled) {
		background: rgba(255, 255, 255, 0.16);
		border-color: rgba(255, 255, 255, 0.3);
	}

	button:disabled {
		opacity: 0.42;
		cursor: not-allowed;
	}
`;

const TopBar = styled.header`
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto auto auto auto;
	align-items: center;
	gap: 0.55rem;
	min-width: 0;
`;

const BrandBlock = styled.div`
	display: flex;
	flex-direction: column;
`;

const Title = styled.h1`
	margin: 0;
	font-size: 1.35rem;
	line-height: 1;
	letter-spacing: 0;
`;

const Subtitle = styled.span`
	color: ${colors.textMuted};
	font-size: 0.68rem;
`;

const PhaseStrip = styled.div`
	display: flex;
	align-items: center;
	gap: 0.25rem;
	min-width: 0;
	overflow: hidden;
`;

const PhasePill = styled.span`
	flex: 0 0 auto;
	padding: 0.32rem 0.42rem;
	border: 1px solid rgba(255, 255, 255, 0.14);
	border-radius: 4px;
	font-size: 0.62rem;
	text-transform: uppercase;
	color: ${colors.textMuted};

	&[data-active='true'] {
		color: ${colors.text};
		background: rgba(255, 255, 255, 0.12);
		border-color: rgba(255, 255, 255, 0.32);
	}
`;

const HeaderMetric = styled.div`
	display: flex;
	flex-direction: column;
	gap: 0.12rem;
	min-width: 4.25rem;

	span {
		color: ${colors.textMuted};
		font-size: 0.58rem;
		text-transform: uppercase;
	}

	b {
		font-size: 0.78rem;
	}
`;

const PlayerCount = styled.div`
	display: flex;
	border: 1px solid rgba(255, 255, 255, 0.16);
	border-radius: 5px;
	overflow: hidden;

	button {
		border: 0;
		padding: 0.38rem 0.5rem;
		background: transparent;
		color: ${colors.textMuted};
		cursor: pointer;
	}

	button[data-active='true'] {
		background: rgba(255, 255, 255, 0.16);
		color: ${colors.text};
	}
`;

const Layout = styled.div`
	display: grid;
	grid-template-columns: minmax(0, 1fr) 23rem;
	gap: 0.55rem;
	min-height: 0;
	height: 100%;
`;

const MainColumn = styled.main`
	display: grid;
	grid-template-rows: 3.25rem minmax(0, 1fr) 11.6rem;
	gap: 0.5rem;
	min-width: 0;
	min-height: 0;
`;

const SideColumn = styled.aside`
	display: grid;
	grid-auto-rows: auto;
	align-content: start;
	gap: 0.5rem;
	min-height: 0;
	overflow-y: auto;
	padding-right: 0.1rem;
`;

const Panel = styled.section`
	min-height: 0;
	overflow: hidden;
	background: rgba(${colorsRGBA.board}, 0.9);
	border: 1px solid rgba(255, 255, 255, 0.12);
	border-radius: 6px;
	padding: 0.55rem;
	box-shadow: 0 10px 35px rgba(0, 0, 0, 0.16);
`;

const PhaseBannerRoot = styled.div`
	position: absolute;
	top: 3.35rem;
	left: 50%;
	z-index: 20;
	display: flex;
	align-items: center;
	gap: 0.55rem;
	padding: 0.45rem 0.7rem;
	border: 1px solid rgba(255, 255, 255, 0.14);
	border-radius: 6px;
	background: rgba(10, 12, 18, 0.86);
	box-shadow: 0 18px 45px rgba(0, 0, 0, 0.28);
	pointer-events: none;
	transform: translateX(-50%);
	text-transform: uppercase;
	animation: phaseBannerIn 520ms cubic-bezier(0.2, 0.8, 0.2, 1);

	strong {
		font-size: 0.72rem;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.62rem;
	}

	@keyframes phaseBannerIn {
		from {
			opacity: 0;
			transform: translateX(-50%) translateY(-12px) scale(0.97);
		}
		to {
			opacity: 1;
			transform: translateX(-50%) translateY(0) scale(1);
		}
	}
`;

const LobbyRoot = styled(Panel)`
	display: grid;
	gap: 0.4rem;
`;

const LobbyFields = styled.div`
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 0.35rem;
`;

const RolePicker = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.3rem;

	button {
		display: flex;
		align-items: center;
		justify-content: flex-start;
		gap: 0.25rem;
		min-width: 0;
		min-height: 1.95rem;
		padding-inline: 0.42rem;
	}

	button > span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	button[data-active='true'] {
		background: rgba(255, 255, 255, 0.2);
		border-color: rgba(255, 255, 255, 0.38);
	}

	button[data-claimed='true'] {
		border-color: rgba(255, 255, 255, 0.28);
	}
`;

const RoleClaim = styled.small`
	margin-left: auto;
	max-width: 5.6rem;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	color: ${colors.textMuted};
	font-size: 0.48rem;
	font-weight: 800;

	&[data-self='true'] {
		color: ${colors.text};
	}
`;

const LobbyFooter = styled.div`
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.5rem;
	color: ${colors.textMuted};
	font-size: 0.58rem;

	label {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: ${colors.text};
		font-weight: 700;
	}
`;

const RoleBoard = styled(Panel)<{ role: RoleName }>`
	display: grid;
	gap: 0.45rem;
	border-color: ${p => colors.role[p.role]};
	box-shadow:
		0 0 0 2px ${p => colors.role[p.role]} inset,
		0 10px 35px rgba(0, 0, 0, 0.16);
	background: rgba(${colorsRGBA.board}, 0.82);
`;

const RoleBoardHeader = styled.div`
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.5rem;
	min-width: 0;
`;

const RoleBoardScore = styled.div`
	flex: 0 0 auto;
	padding: 0.24rem 0.42rem;
	border-radius: 999px;
	background: rgba(255, 255, 255, 0.11);
	font-size: 0.72rem;
	font-weight: 900;
`;

const BoardMetricGrid = styled.div`
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 0.26rem;
`;

const BoardSmallGrid = styled.div`
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 0.26rem;
`;

const BoardMetric = styled.div`
	min-width: 0;
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto;
	align-items: center;
	gap: 0.24rem;
	padding: 0.24rem 0.28rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.065);

	span {
		min-width: 0;
		color: ${colors.textMuted};
		font-size: 0.52rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	b {
		font-size: 0.68rem;
	}
`;

const BoardDetails = styled.div`
	display: grid;
	gap: 0.36rem;
`;

const LaborPressurePanel = styled.div`
	display: grid;
	gap: 0.3rem;
	padding: 0.32rem;
	border: 1px solid rgba(255, 255, 255, 0.1);
	border-radius: 5px;
	background: rgba(255, 255, 255, 0.045);

	&[data-ready='true'] {
		border-color: rgba(255, 255, 255, 0.26);
	}

	&[data-active='true'] {
		border-color: ${colors.role.workingClass};
		background: rgba(237, 28, 37, 0.13);
	}
`;

const LaborPressureHeader = styled.div`
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.4rem;

	span {
		color: ${colors.textMuted};
		font-size: 0.56rem;
		font-weight: 850;
		text-transform: uppercase;
	}

	b {
		padding: 0.12rem 0.36rem;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.12);
		font-size: 0.54rem;
	}
`;

const LaborPressureSplit = styled.div`
	display: grid;
	grid-template-columns: repeat(4, minmax(0, 1fr));
	gap: 0.22rem;
`;

const LaborPressureTarget = styled.div<{ role: RoleName }>`
	display: grid;
	justify-items: center;
	gap: 0.08rem;
	min-width: 0;
	padding: 0.22rem 0.18rem;
	border-radius: 4px;
	background: rgba(${p => colorsRGBA.role[p.role]}, 0.12);

	span {
		max-width: 100%;
		overflow: hidden;
		color: ${colors.textMuted};
		font-size: 0.44rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	b {
		color: ${colors.text};
		font-size: 0.58rem;
	}
`;

const TrackRow = styled.div`
	display: grid;
	grid-template-columns: 4.2rem minmax(0, 1fr) 1.6rem;
	align-items: center;
	gap: 0.35rem;

	> span {
		color: ${colors.textMuted};
		font-size: 0.58rem;
		font-weight: 700;
	}

	> b {
		text-align: right;
		font-size: 0.64rem;
	}
`;

const TrackTicks = styled.div`
	display: grid;
	grid-auto-flow: column;
	grid-auto-columns: minmax(0.18rem, 1fr);
	gap: 1px;
	min-width: 0;
`;

const TrackTick = styled.div`
	height: 0.5rem;
	border-radius: 1px;
	background: rgba(255, 255, 255, 0.12);

	&[data-active='true'] {
		background: ${colors.text};
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.35);
	}
`;

const UnionBoardGrid = styled.div`
	display: grid;
	grid-template-columns: repeat(5, minmax(0, 1fr));
	gap: 0.24rem;
`;

const UnionBadge = styled.div`
	min-width: 0;
	display: grid;
	justify-items: center;
	gap: 0.12rem;
	padding: 0.24rem 0.18rem;
	border: 1px solid rgba(255, 255, 255, 0.1);
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.055);

	span,
	b {
		max-width: 100%;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.47rem;
	}

	b {
		font-size: 0.52rem;
	}

	&[data-ready='true'] {
		border-color: rgba(126, 231, 135, 0.65);
		background: rgba(126, 231, 135, 0.12);
	}

	&[data-union='true'] {
		border-color: ${colors.role.workingClass};
		background: rgba(237, 28, 37, 0.13);
	}
`;

const MarketList = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.24rem;
`;

const MarketItem = styled.div`
	min-width: 0;
	padding: 0.28rem 0.34rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.06);
	color: ${colors.textMuted};
	font-size: 0.58rem;
	font-weight: 700;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
`;

const CurrentPanel = styled(Panel)`
	display: grid;
	grid-template-rows: auto auto auto auto;
	overflow-y: auto;
`;

const FinalWinnerBadge = styled.div`
	max-width: 11rem;
	padding: 0.28rem 0.42rem;
	border-radius: 5px;
	background: rgba(126, 231, 135, 0.16);
	color: ${colors.text};
	font-size: 0.62rem;
	font-weight: 900;
	text-align: right;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
`;

const FinalScoreList = styled.div`
	display: grid;
	gap: 0.42rem;
`;

const FinalScoreRow = styled.div<{ role: RoleName }>`
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto;
	align-items: center;
	gap: 0.52rem;
	padding: 0.48rem;
	border: 1px solid rgba(${p => colorsRGBA.role[p.role]}, 0.36);
	border-radius: 6px;
	background: rgba(${p => colorsRGBA.role[p.role]}, 0.12);

	&[data-winner='true'] {
		border-color: rgba(126, 231, 135, 0.6);
		background:
			linear-gradient(90deg, rgba(126, 231, 135, 0.16), rgba(${p => colorsRGBA.role[p.role]}, 0.13)),
			rgba(12, 14, 20, 0.9);
	}

	div {
		min-width: 0;
		display: grid;
		gap: 0.08rem;
	}

	strong,
	span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	strong {
		font-size: 0.78rem;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.58rem;
		font-weight: 800;
	}

	b {
		color: ${colors.text};
		font-size: 0.9rem;
	}
`;

const DemoResolution = styled.div`
	display: grid;
	gap: 0.45rem;

	> div:first-of-type {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.45rem;
		padding: 0.34rem;
		border: 1px solid rgba(${colorsRGBA.role.workingClass}, 0.34);
		border-radius: 5px;
		background: rgba(${colorsRGBA.role.workingClass}, 0.13);
	}

	strong {
		font-size: 0.8rem;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.62rem;
		font-weight: 800;
	}
`;

const DemoAllocationGrid = styled.div`
	display: grid;
	gap: 0.28rem;
`;

const DemoAllocationRow = styled.div<{ role: RoleName }>`
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) 1.65rem 2.4rem 1.65rem;
	align-items: center;
	gap: 0.28rem;
	padding: 0.32rem;
	border-radius: 5px;
	background: rgba(${p => colorsRGBA.role[p.role]}, 0.12);

	div {
		min-width: 0;
	}

	b,
	span {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	b {
		font-size: 0.65rem;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.52rem;
		font-weight: 750;
	}

	input,
	button {
		min-width: 0;
		height: 1.65rem;
		border-radius: 4px;
		text-align: center;
	}
`;

const CoverNeedsGrid = styled.div`
	display: grid;
	gap: 0.36rem;
`;

const CoverNeedsCard = styled.div<{ role: WorkingMiddleRole }>`
	display: grid;
	gap: 0.34rem;
	padding: 0.36rem;
	border-radius: 5px;
	background: rgba(${p => colorsRGBA.role[p.role]}, 0.12);
`;

const CoverNeedsSummary = styled.div`
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto;
	align-items: center;
	gap: 0.42rem;

	div {
		min-width: 0;
	}

	b,
	span {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	b {
		font-size: 0.68rem;
	}

	strong {
		font-size: 0.72rem;
	}
`;

const CoverNeedsSourceList = styled.div`
	display: grid;
	gap: 0.24rem;
`;

const CoverNeedsSourceRow = styled.div`
	display: grid;
	grid-template-columns: minmax(0, 1fr) 1.55rem 2.45rem 1.55rem;
	align-items: center;
	gap: 0.24rem;
	padding: 0.26rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.055);

	div {
		min-width: 0;
	}

	b,
	span {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	b {
		font-size: 0.62rem;
	}

	input,
	button {
		min-width: 0;
		height: 1.55rem;
		border-radius: 4px;
		text-align: center;
	}
`;

const CoverNeedsCovered = styled.small`
	color: ${colors.textMuted};
	font-size: 0.56rem;
	font-weight: 800;
`;

const ImfPriceGrid = styled.div`
	display: grid;
	gap: 0.36rem;
`;

const ImfPriceCard = styled.div<{ role: PriceSetterRole }>`
	display: grid;
	gap: 0.34rem;
	padding: 0.36rem;
	border-radius: 5px;
	background: rgba(${p => colorsRGBA.role[p.role]}, 0.12);
`;

const ImfPriceRow = styled.div`
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(5.8rem, 0.55fr);
	align-items: center;
	gap: 0.3rem;
	padding: 0.26rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.055);

	div {
		min-width: 0;
	}

	b,
	span {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	b {
		font-size: 0.62rem;
	}
`;

const EventPenaltyList = styled.div`
	display: grid;
	gap: 0.32rem;
`;

const EventPenaltyCard = styled.div`
	display: grid;
	gap: 0.28rem;
	padding: 0.34rem;
	border-radius: 5px;
	background: rgba(${colorsRGBA.role.state}, 0.12);

	> div:first-of-type {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
	}

	strong,
	span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
`;

const EventPenaltyRoles = styled.div`
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 0.24rem;

	button {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 0.22rem;
		min-width: 0;
		padding: 0.28rem;
		border: 1px solid rgba(255, 255, 255, 0.12);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.06);
		color: ${colors.textMuted};
		font-size: 0.56rem;
		font-weight: 850;
		cursor: pointer;
	}

	button[data-selected='true'] {
		background: rgba(${colorsRGBA.role.state}, 0.26);
		border-color: rgba(${colorsRGBA.role.state}, 0.46);
		color: ${colors.text};
	}

	span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	b {
		font-size: 0.62rem;
	}
`;

const CardEffectResult = styled.div`
	display: grid;
	gap: 0.26rem;
	padding: 0.34rem;
	border-radius: 4px;
	background: rgba(126, 231, 135, 0.08);
	border: 1px solid rgba(126, 231, 135, 0.22);

	&[data-pending='true'] {
		background: rgba(255, 190, 92, 0.1);
		border-color: rgba(255, 190, 92, 0.28);
	}

	> div:first-of-type {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.45rem;
		min-width: 0;
	}

	strong,
	span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	strong {
		font-size: 0.62rem;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.52rem;
		font-weight: 800;
	}
`;

const EffectChipList = styled.div`
	display: flex;
	flex-wrap: wrap;
	gap: 0.18rem;
	min-width: 0;
`;

const EffectChip = styled.span`
	max-width: 100%;
	padding: 0.14rem 0.24rem;
	border-radius: 999px;
	background: rgba(255, 255, 255, 0.12);
	color: ${colors.textMuted};
	font-size: 0.48rem;
	font-weight: 800;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;

	&[data-applied='true'] {
		color: ${colors.text};
		background: rgba(126, 231, 135, 0.16);
	}
`;

const CardDecisionRoot = styled.div`
	display: grid;
	gap: 0.24rem;
	padding-top: 0.28rem;
	border-top: 1px solid rgba(255, 255, 255, 0.1);

	strong {
		font-size: 0.55rem;
		text-transform: uppercase;
		color: ${colors.textMuted};
	}

	small {
		color: ${colors.textMuted};
		font-size: 0.5rem;
		font-weight: 700;
	}
`;

const CardDecisionRow = styled.div`
	display: grid;
	grid-template-columns: minmax(0, 1fr) 3.2rem auto;
	gap: 0.22rem;

	&[data-mode='choice'] {
		grid-template-columns: minmax(0, 1fr) auto;
	}

	select,
	button {
		min-width: 0;
	}
`;

const ElectionPanel = styled(Panel)`
	max-height: 9.5rem;
	overflow: auto;
`;

const LogPanel = styled(Panel)`
	display: grid;
	grid-template-rows: auto minmax(0, 1fr);
	max-height: 20rem;
`;

const WaitingPanel = styled.div`
	display: flex;
	flex-direction: column;
	gap: 0.35rem;
	padding: 0.55rem;
	border-radius: 5px;
	background: rgba(255, 255, 255, 0.05);
	color: ${colors.textMuted};
	font-size: 0.7rem;

	strong {
		color: ${colors.text};
	}
`;

const PanelHeader = styled.div`
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.55rem;
	margin-bottom: 0.45rem;
`;

const PanelTitle = styled.h2`
	margin: 0;
	font-size: 0.78rem;
	line-height: 1.1;
	letter-spacing: 0;
`;

const PanelSubtitle = styled.div`
	color: ${colors.textMuted};
	font-size: 0.62rem;
	margin-top: 0.12rem;
`;

const ScoreRoot = styled.div`
	display: grid;
	grid-template-columns: repeat(4, minmax(0, 1fr));
	gap: 0.45rem;
	min-height: 0;
`;

const ScoreCard = styled.div<{ role: RoleName }>`
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto;
	align-items: center;
	gap: 0.45rem;
	min-height: 0;
	padding: 0.45rem;
	border-radius: 6px;
	background: rgba(0, 0, 0, 0.22);
	box-shadow: inset 0 0 0 2px ${p => colors.role[p.role]};
	transition:
		transform 180ms ease,
		background 180ms ease;

	&[data-active='true'] {
		background: rgba(255, 255, 255, 0.1);
	}

	strong,
	span {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	strong {
		line-height: 1.08;
		font-size: 0.78rem;
	}

	span {
		white-space: nowrap;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.68rem;
	}
`;

const ResourceInline = styled.div`
	display: flex;
	align-items: center;
	gap: 0.25rem;
	font-weight: 700;
`;

const BoardRoot = styled.section`
	min-height: 0;
	display: grid;
	grid-template-rows: auto repeat(3, minmax(0, 1fr));
	gap: 0.35rem;
	overflow: hidden;
	background: rgba(${colorsRGBA.board}, 0.82);
	border: 1px solid rgba(255, 255, 255, 0.12);
	border-radius: 6px;
	padding: 0.5rem;
`;

const BoardHeader = styled.div`
	display: flex;
	align-items: start;
	justify-content: space-between;
	gap: 0.65rem;
	min-width: 0;
`;

const Legend = styled.div`
	display: flex;
	gap: 0.25rem;
	flex-wrap: wrap;

	span {
		padding: 0.22rem 0.34rem;
		border-radius: 4px;
		font-size: 0.58rem;
		background: rgba(255, 255, 255, 0.08);
	}

	span[data-status='operational'] {
		box-shadow: inset 0 -2px 0 #56d364;
	}
	span[data-status='partial'] {
		box-shadow: inset 0 -2px 0 #f0c44c;
	}
	span[data-status='strike'] {
		box-shadow: inset 0 -2px 0 ${colors.role.workingClass};
	}
`;

const Sector = styled.div<{ role: CompanyOwnerRole }>`
	min-height: 0;
	display: grid;
	grid-template-rows: auto minmax(0, 1fr);
	gap: 0.25rem;
	padding: 0.35rem;
	border: 1px solid rgba(255, 255, 255, 0.1);
	border-left: 3px solid ${p => colors.role[p.role]};
	border-radius: 5px;
	background: rgba(0, 0, 0, 0.12);
`;

const SectorHeader = styled.div`
	display: flex;
	align-items: center;
	justify-content: space-between;
	min-width: 0;

	strong {
		font-size: 0.72rem;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.62rem;
	}
`;

const CompanyGrid = styled.div<{ role: CompanyOwnerRole }>`
	display: grid;
	grid-template-columns: repeat(
		${p => (p.role === RoleEnum.capitalist ? 6 : p.role === RoleEnum.middleClass ? 4 : 3)},
		minmax(0, 1fr)
	);
	grid-template-rows: repeat(${p => (p.role === RoleEnum.state ? 3 : 2)}, minmax(0, 1fr));
	gap: 0.3rem;
	min-height: 0;
`;

const CompanyTileRoot = styled.article<{ industry: Industry }>`
	min-height: 0;
	display: flex;
	flex-direction: column;
	border-radius: 5px;
	overflow: hidden;
	background: linear-gradient(rgba(0, 0, 0, 0.18), rgba(0, 0, 0, 0.16)), ${p => colors.industry[p.industry]};
	box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.18);
	transition:
		transform 160ms ease,
		filter 160ms ease,
		box-shadow 160ms ease;

	&:hover {
		transform: translateY(-1px);
		filter: brightness(1.06);
	}

	&[data-status='empty'] {
		filter: saturate(0.55) brightness(0.78);
	}

	&[data-status='partial'] {
		box-shadow:
			inset 0 0 0 1px rgba(255, 255, 255, 0.22),
			0 0 0 2px #f0c44c;
	}

	&[data-status='strike'] {
		animation: pulseStrike 1.4s ease-in-out infinite;
	}

	@keyframes pulseStrike {
		0%,
		100% {
			box-shadow: 0 0 0 1px ${colors.role.workingClass};
		}
		50% {
			box-shadow: 0 0 0 4px ${colors.role.workingClass};
		}
	}
`;

const CompanyTop = styled.div`
	display: flex;
	align-items: start;
	justify-content: space-between;
	gap: 0.45rem;
	min-height: 1.35rem;
	padding: 0.22rem 0.3rem;
	background: rgba(0, 0, 0, 0.42);

	strong {
		font-size: 0.55rem;
		line-height: 1.12;
		letter-spacing: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	span {
		display: flex;
		align-items: center;
		gap: 0.16rem;
		font-size: 0.56rem;
		flex: 0 0 auto;
	}
`;

const CompanyMiddle = styled.div`
	flex: 1 1 auto;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.22rem;
	padding: 0.28rem;
	min-height: 0;
`;

const ProductionBadge = styled.div<{ industry: Industry }>`
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 0.16rem;
	min-width: 1.75rem;
	height: 1.45rem;
	border-radius: 4px;
	font-size: 0.82rem;
	font-weight: 800;
	background: rgba(0, 0, 0, 0.34);
`;

const WorkerSlots = styled.div`
	display: flex;
	align-items: center;
	justify-content: flex-end;
	gap: 0.14rem;
	flex-wrap: wrap;
	min-width: 0;
`;

const WorkerDot = styled.span<{ type: CompanyWorkerType }>`
	position: relative;
	width: 1.14rem;
	height: 1.14rem;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	border-radius: 999px;
	border: 1px dashed rgba(255, 255, 255, 0.62);
	background: rgba(0, 0, 0, 0.2);
	color: ${colors.text};
	font-size: 0.5rem;
	font-weight: 800;
	will-change: transform;
	transition: transform 160ms ease;

	&[data-filled='false'] {
		color: ${p => colors.worker[p.type]};
		border-color: rgba(255, 255, 255, 0.45);
		background: rgba(0, 0, 0, 0.28);
	}

	&[data-filled='false'] svg {
		opacity: 0.9;
		filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.55));
	}

	&[data-filled='true'] {
		border-style: solid;
		border-color: rgba(255, 255, 255, 0.86);
		background: ${p => colors.worker[p.type]};
		color: #111;
		box-shadow:
			0 5px 12px rgba(0, 0, 0, 0.3),
			inset 0 0 0 1px rgba(0, 0, 0, 0.12);
		animation: workerDrop 420ms cubic-bezier(0.18, 0.9, 0.2, 1);
	}

	&[data-filled='true']::after {
		content: '';
		position: absolute;
		inset: -0.24rem;
		border: 1px solid rgba(255, 255, 255, 0.68);
		border-radius: 999px;
		animation: workerRipple 620ms ease-out forwards;
		pointer-events: none;
	}

	&[data-optional='true'] {
		opacity: 0.72;
	}

	&[data-committed='true'] {
		transform: rotate(90deg);
	}

	@keyframes workerDrop {
		from {
			transform: translateY(-12px) scale(0.7) rotate(-14deg);
			opacity: 0.2;
		}
		65% {
			transform: translateY(2px) scale(1.1) rotate(3deg);
			opacity: 1;
		}
		to {
			transform: translateY(0) scale(1);
			opacity: 1;
		}
	}

	@keyframes workerRipple {
		from {
			opacity: 0.92;
			transform: scale(0.68);
		}
		to {
			opacity: 0;
			transform: scale(1.8);
		}
	}
`;

const AutoWorker = styled.span`
	border-radius: 999px;
	padding: 0.22rem 0.34rem;
	background: rgba(255, 255, 255, 0.18);
	font-size: 0.58rem;
	font-weight: 800;
`;

const CompanyBottom = styled.div`
	display: flex;
	align-items: center;
	gap: 0.2rem;
	min-height: 1.1rem;
	padding: 0.18rem 0.26rem;
	background: rgba(0, 0, 0, 0.26);
`;

const WageStrip = styled.div`
	flex: 1 1 auto;
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 0.18rem;

	span {
		text-align: center;
		font-size: 0.48rem;
		border-radius: 3px;
		padding: 0.08rem 0.06rem;
		background: rgba(255, 255, 255, 0.1);
		color: ${colors.textMuted};
	}

	span[data-active='true'] {
		background: rgba(255, 255, 255, 0.28);
		color: ${colors.text};
		font-weight: 800;
	}

	span[data-disabled='true'] {
		opacity: 0.34;
	}
`;

const SmallFlag = styled.span`
	flex: 0 0 auto;
	padding: 0.1rem 0.18rem;
	border-radius: 3px;
	font-size: 0.46rem;
	font-weight: 800;
	background: rgba(255, 255, 255, 0.16);

	&[data-alert='true'] {
		background: ${colors.role.workingClass};
	}
`;

const EmptyCompanySlot = styled.div<{ role: CompanyOwnerRole }>`
	min-height: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	border-radius: 5px;
	border: 1px dashed ${p => colors.role[p.role]};
	color: ${p => colors.role[p.role]};
	background: rgba(255, 255, 255, 0.035);
	font-size: 1.35rem;
`;

const BottomGrid = styled.div`
	display: grid;
	grid-template-columns: 1.05fr 1fr 1.2fr;
	gap: 0.5rem;
	align-items: stretch;
	min-height: 0;
`;

const PolicyGrid = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.16rem;
	margin-top: 0.32rem;
`;

const PolicyTrack = styled.div`
	display: grid;
	grid-template-columns: minmax(0, 1fr) repeat(3, 1.25rem);
	gap: 0.12rem;
`;

const PolicyNameCell = styled.div<{ policy: PolicyName }>`
	display: flex;
	align-items: center;
	gap: 0.18rem;
	padding: 0.13rem 0.18rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.08);
	font-size: 0.5rem;
	line-height: 1;
	overflow: hidden;
	text-overflow: ellipsis;

	span {
		width: 0.9rem;
		height: 0.9rem;
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		background: ${p => colors.policies[p.policy]};
		font-weight: 800;
	}
`;

const PolicyCell = styled.div`
	min-height: 1.08rem;
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 0.18rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.06);
	color: ${colors.textMuted};
	font-weight: 700;
	font-size: 0.58rem;

	&[data-active='true'] {
		background: rgba(255, 255, 255, 0.22);
		color: ${colors.text};
	}
`;

const PolicyLockMark = styled.span`
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 0.98rem;
	height: 0.98rem;
	border-radius: 999px;
	border: 1px solid rgba(255, 255, 255, 0.42);
	background: rgba(10, 17, 32, 0.74);
	box-shadow: 0 0 0 1px rgba(10, 17, 32, 0.48);
`;

const VoteBagStrip = styled.div`
	display: flex;
	align-items: center;
	gap: 0.22rem;
	margin-top: 0.4rem;
	min-height: 1.3rem;
`;

const VoteCubeStat = styled.div<{ role: (typeof votingRoles)[number] }>`
	display: inline-flex;
	align-items: center;
	gap: 0.16rem;
	min-width: 2.35rem;
	padding: 0.14rem 0.22rem;
	border-radius: 4px;
	background: rgba(${colorsRGBA.board}, 0.68);
	border: 1px solid ${p => colors.role[p.role]};
	font-size: 0.58rem;
	font-weight: 800;
`;

const VoteRevealStat = styled.div`
	display: flex;
	align-items: center;
	gap: 0.18rem;
	margin-left: auto;
	color: ${colors.textMuted};
	font-size: 0.55rem;
	text-transform: uppercase;
`;

const CardThumb = styled.img`
	width: 1.85rem;
	aspect-ratio: 0.7;
	object-fit: cover;
	border-radius: 4px;
`;

const ExportRows = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.22rem;
	margin-top: 0.28rem;
`;

const ExportRow = styled.div`
	display: grid;
	grid-template-columns: auto 1fr auto auto;
	align-items: center;
	gap: 0.18rem;
	padding: 0.18rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.06);

	span,
	small {
		font-size: 0.5rem;
		white-space: nowrap;
	}

	small {
		color: ${colors.textMuted};
	}

	&[data-positive='true'] small {
		color: #7ee787;
	}
`;

const RevealedCardStrip = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.22rem;
	margin-top: 0.28rem;
`;

const RevealedCard = styled.div`
	padding: 0.2rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.08);

	span,
	b {
		display: block;
		font-size: 0.5rem;
		line-height: 1.15;
	}

	span {
		color: ${colors.textMuted};
	}
`;

const MarketSection = styled.div`
	display: grid;
	grid-template-columns: 5.2rem minmax(0, 1fr);
	gap: 0.25rem;
	align-items: start;

	& + & {
		margin-top: 0.28rem;
	}

	> strong {
		display: block;
		font-size: 0.56rem;
		color: ${colors.textMuted};
	}
`;

const MarketCards = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.25rem;
`;

const MiniCompanyRoot = styled.div<{ industry: Industry }>`
	min-height: 1.45rem;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.25rem;
	padding: 0.18rem;
	border-radius: 4px;
	background: ${p => colors.industry[p.industry]};

	strong {
		font-size: 0.5rem;
		line-height: 1.1;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	span {
		display: flex;
		align-items: center;
		gap: 0.18rem;
		font-weight: 800;
	}
`;

const DealCards = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.25rem;
`;

const DealCard = styled.div`
	padding: 0.18rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.07);

	b,
	span,
	small {
		display: block;
	}

	b {
		font-size: 0.5rem;
	}

	span,
	small {
		font-size: 0.48rem;
		color: ${colors.textMuted};
	}
`;

const DealSplitGrid = styled.div`
	display: grid;
	gap: 0.22rem;
	margin-top: 0.25rem;
	padding: 0.28rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.05);

	small {
		color: ${colors.textMuted};
		font-size: 0.5rem;
		font-weight: 800;
	}
`;

const BuildPlan = styled.div`
	display: grid;
	gap: 0.26rem;
	margin-top: 0.25rem;
	padding: 0.3rem;
	border: 1px solid rgba(255, 255, 255, 0.1);
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.05);

	&[data-ready='true'] {
		border-color: rgba(126, 231, 135, 0.48);
	}

	label {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		color: ${colors.textMuted};
		font-size: 0.52rem;
		font-weight: 800;
	}
`;

const MarketRefreshPanel = styled.div`
	display: grid;
	gap: 0.28rem;
	margin-bottom: 0.34rem;
`;

const MarketRefreshGrid = styled.div`
	display: grid;
	grid-template-columns: repeat(4, minmax(0, 1fr));
	gap: 0.22rem;

	button {
		display: grid;
		gap: 0.08rem;
		min-width: 0;
		padding: 0.28rem;
		border: 1px solid rgba(255, 255, 255, 0.1);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.045);
		color: ${colors.textMuted};
		text-align: left;
	}

	button[data-selected='true'] {
		border-color: rgba(255, 190, 92, 0.65);
		background: rgba(255, 190, 92, 0.13);
		color: ${colors.text};
	}

	strong,
	span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	strong {
		font-size: 0.54rem;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.46rem;
		font-weight: 750;
	}
`;

const BuildPlanHeader = styled.div`
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.4rem;

	strong {
		min-width: 0;
		overflow: hidden;
		color: ${colors.text};
		font-size: 0.62rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	span {
		flex: 0 0 auto;
		color: ${colors.textMuted};
		font-size: 0.52rem;
		font-weight: 850;
	}
`;

const BuildRolePicker = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.22rem;

	button {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.25rem;
		min-width: 0;
		padding: 0.24rem;
		font-size: 0.5rem;
	}

	button[data-selected='true'] {
		background: rgba(255, 255, 255, 0.2);
	}
`;

const BuildSlotRow = styled.div`
	display: flex;
	flex-wrap: wrap;
	gap: 0.18rem;
`;

const BuildSlot = styled.div`
	display: flex;
	align-items: center;
	gap: 0.14rem;
	max-width: 100%;
	padding: 0.16rem 0.22rem;
	border-radius: 999px;
	background: rgba(0, 0, 0, 0.18);
	opacity: 1;

	&[data-optional='true'] {
		opacity: 0.62;
	}

	span {
		overflow: hidden;
		color: ${colors.textMuted};
		font-size: 0.43rem;
		font-weight: 750;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
`;

const BuildWorkerRow = styled.div`
	display: flex;
	flex-wrap: wrap;
	gap: 0.18rem;
`;

const BuildWorkerChip = styled.div<{ role: WorkingMiddleRole }>`
	display: flex;
	align-items: center;
	gap: 0.16rem;
	padding: 0.16rem 0.24rem;
	border-radius: 999px;
	background: rgba(${p => colorsRGBA.role[p.role]}, 0.16);

	span {
		color: ${colors.text};
		font-size: 0.5rem;
		font-weight: 850;
	}
`;

const BuildPlanIssue = styled.small`
	color: ${colors.textMuted};
	font-size: 0.5rem;
	font-weight: 800;
`;

const DealSplitRow = styled.div`
	display: grid;
	grid-template-columns: minmax(0, 1fr) 4rem 4rem;
	gap: 0.22rem;
	align-items: center;

	span {
		color: ${colors.text};
		font-size: 0.56rem;
		font-weight: 800;
	}
`;

const ResourceMixRow = styled(DealSplitRow)`
	grid-template-columns: minmax(0, 1fr) 4rem;
`;

const DealSplitLegend = styled.div`
	display: grid;
	grid-template-columns: minmax(0, 1fr) 4rem 4rem;
	gap: 0.22rem;
	color: ${colors.textMuted};
	font-size: 0.48rem;
	font-weight: 800;
	text-align: center;

	span:first-of-type {
		grid-column: 2;
	}
`;

const HandStrip = styled.div`
	display: flex;
	gap: 0.3rem;
	margin-bottom: 0;
	overflow-x: auto;
	padding-bottom: 0.12rem;
`;

const ActionCardButton = styled.button`
	flex: 0 0 4.6rem;
	display: flex;
	flex-direction: column;
	align-items: stretch;
	gap: 0.18rem;
	min-height: 4.4rem;
	padding: 0.25rem;
	border: 1px solid rgba(255, 255, 255, 0.14);
	border-radius: 5px;
	background: rgba(255, 255, 255, 0.06);
	color: ${colors.text};
	text-align: left;
	cursor: pointer;
	transition:
		transform 150ms ease,
		border-color 150ms ease;

	&:hover {
		transform: translateY(-8px) scale(1.04);
		border-color: rgba(255, 255, 255, 0.35);
	}

	img {
		width: 100%;
		height: 2.15rem;
		object-fit: cover;
		border-radius: 3px;
	}

	strong {
		font-size: 0.52rem;
		line-height: 1.05;
	}

	span {
		color: ${colors.textMuted};
		font-size: 0.48rem;
	}
`;

const ActionSections = styled.div`
	display: flex;
	flex-direction: column;
	gap: 0.4rem;
	min-height: 0;
	overflow: visible;
`;

const ActionSection = styled.div`
	padding: 0.38rem;
	border-radius: 5px;
	background: rgba(255, 255, 255, 0.045);
`;

const SetupWorkerChoice = styled.div`
	display: grid;
	grid-template-columns: repeat(5, minmax(0, 1fr));
	gap: 0.22rem;

	button {
		display: grid;
		justify-items: center;
		gap: 0.08rem;
		min-width: 0;
		padding: 0.26rem 0.18rem;
		border: 1px solid rgba(255, 255, 255, 0.1);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.045);
		color: ${colors.textMuted};
	}

	button[data-selected='true'] {
		border-color: ${colors.role.middleClass};
		background: rgba(${colorsRGBA.role.middleClass}, 0.16);
		color: ${colors.text};
	}

	span,
	small {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	span {
		font-size: 0.54rem;
		font-weight: 850;
	}

	small {
		color: ${colors.textMuted};
		font-size: 0.44rem;
		font-weight: 750;
	}
`;

const SectionTitle = styled.h3`
	margin: 0 0 0.3rem;
	font-size: 0.62rem;
	color: ${colors.textMuted};
	text-transform: uppercase;
	letter-spacing: 0;
`;

const ButtonRow = styled.div`
	display: flex;
	flex-wrap: wrap;
	gap: 0.25rem;

	button {
		flex: 1 1 auto;
	}

	label {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		min-height: 2rem;
		padding: 0.25rem 0.38rem;
		border: 1px solid rgba(255, 255, 255, 0.12);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.06);
		color: ${colors.textMuted};
		font-size: 0.56rem;
		font-weight: 800;
	}
`;

const FormRow = styled.div`
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(0, 0.75fr) auto auto;
	gap: 0.25rem;

	& + & {
		margin-top: 0.25rem;
	}

	input,
	select,
	button {
		min-width: 0;
	}
`;

const BuyGoodsToolbar = styled.div`
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto auto;
	gap: 0.3rem;
	align-items: stretch;

	label {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		min-width: 0;
		padding: 0.3rem 0.38rem;
		border: 1px solid rgba(255, 255, 255, 0.12);
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.06);
	}

	select {
		width: 100%;
		min-width: 0;
		border: 0;
		background: transparent;
		color: ${colors.text};
		font-weight: 850;
	}

	button {
		min-width: 3.6rem;
	}
`;

const BuyGoodsTotal = styled.div`
	display: grid;
	align-content: center;
	min-width: 5rem;
	padding: 0.25rem 0.42rem;
	border: 1px solid rgba(255, 255, 255, 0.12);
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.055);
	text-align: right;

	span,
	small {
		color: ${colors.textMuted};
		font-size: 0.48rem;
		font-weight: 750;
	}

	b {
		color: ${colors.text};
		font-size: 0.64rem;
	}

	&[data-over='true'] b {
		color: ${colors.role.workingClass};
	}
`;

const BuySourceGrid = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.28rem;
	margin-top: 0.32rem;
`;

const BuySourceCard = styled.div`
	display: grid;
	gap: 0.25rem;
	min-width: 0;
	padding: 0.34rem;
	border: 1px solid rgba(255, 255, 255, 0.1);
	border-radius: 5px;
	background: rgba(255, 255, 255, 0.04);
	box-shadow: inset 0 0 0 1px transparent;
	opacity: 1;

	&[data-disabled='true'] {
		opacity: 0.52;
	}

	&[data-selected='true'] {
		border-color: rgba(255, 255, 255, 0.32);
		background: rgba(255, 255, 255, 0.08);
	}

	&[data-best='true'] {
		box-shadow: inset 0 0 0 1px rgba(119, 191, 142, 0.35);
	}
`;

const BuySourceHeader = styled.div`
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.35rem;
	min-width: 0;

	span {
		min-width: 0;
		overflow: hidden;
		color: ${colors.text};
		font-size: 0.58rem;
		font-weight: 900;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	b {
		flex: 0 0 auto;
		color: ${colors.role.middleClass};
		font-size: 0.56rem;
	}
`;

const BuySourceStats = styled.div`
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 0.22rem;

	span {
		display: flex;
		justify-content: space-between;
		gap: 0.2rem;
		padding: 0.18rem 0.24rem;
		border-radius: 3px;
		background: rgba(0, 0, 0, 0.18);
		color: ${colors.textMuted};
		font-size: 0.48rem;
		font-weight: 750;
	}

	b {
		color: ${colors.text};
	}
`;

const BuySourceStepper = styled.div`
	display: grid;
	grid-template-columns: 1.45rem minmax(0, 1fr) 1.45rem 2.3rem;
	gap: 0.2rem;

	button,
	input {
		width: 100%;
		min-width: 0;
		min-height: 1.7rem;
		text-align: center;
	}

	button {
		padding: 0;
	}
`;

const BuySourceNote = styled.small`
	min-height: 0.7rem;
	color: ${colors.textMuted};
	font-size: 0.48rem;
	font-weight: 750;
`;

const PrimaryButton = styled.button`
	border: 0;
	border-radius: 4px;
	padding: 0.38rem 0.55rem;
	background: rgba(255, 255, 255, 0.18);
	color: ${colors.text};
	font-weight: 800;
	cursor: pointer;

	&:disabled {
		cursor: not-allowed;
		opacity: 0.42;
	}
`;

const WorkerPicker = styled.div`
	display: flex;
	flex-wrap: wrap;
	gap: 0.22rem;
	margin-top: 0.3rem;

	button {
		border: 1px solid rgba(255, 255, 255, 0.12);
		border-radius: 999px;
		padding: 0.18rem 0.34rem;
		background: transparent;
		color: ${colors.textMuted};
		font-size: 0.56rem;
		cursor: pointer;
	}

	button[data-selected='true'] {
		background: rgba(255, 255, 255, 0.22);
		color: ${colors.text};
	}
`;

const UnionGrid = styled.div`
	display: grid;
	grid-template-columns: repeat(5, minmax(0, 1fr));
	gap: 0.22rem;
	margin-top: 0.3rem;
`;

const UnionCell = styled.div`
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 0.16rem;
	padding: 0.18rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.06);
	font-size: 0.56rem;

	&[data-ready='true'] {
		background: rgba(126, 231, 135, 0.18);
	}

	&[data-built='true'] {
		background: rgba(255, 255, 255, 0.2);
	}
`;

const TransactionPicker = styled.div`
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.22rem;
	margin-bottom: 0.28rem;

	button {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 0.16rem;
		border: 1px solid rgba(255, 255, 255, 0.12);
		border-radius: 4px;
		background: transparent;
		color: ${colors.textMuted};
		padding: 0.2rem;
		font-size: 0.56rem;
		text-align: left;
	}

	button:disabled {
		opacity: 0.42;
	}

	button span {
		color: ${colors.text};
		font-weight: 850;
	}

	button small {
		grid-column: 2;
		color: ${colors.textMuted};
		font-size: 0.45rem;
		font-weight: 750;
	}

	button[data-selected='true'] {
		background: rgba(255, 255, 255, 0.18);
		color: ${colors.text};
	}
`;

const ElectionCard = styled.div`
	padding: 0.35rem;
	border-radius: 5px;
	background: rgba(255, 255, 255, 0.055);

	& + & {
		margin-top: 0.3rem;
	}

	> strong {
		display: block;
		margin-bottom: 0.24rem;
	}
`;

const ElectionVote = styled.div`
	display: grid;
	grid-template-columns: 1fr 4rem;
	gap: 0.25rem;
	align-items: center;
	margin-top: 0.18rem;

	label {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		font-size: 0.62rem;
	}
`;

const LogCount = styled.div`
	width: 2rem;
	height: 2rem;
	display: flex;
	align-items: center;
	justify-content: center;
	border-radius: 999px;
	background: rgba(255, 255, 255, 0.14);
	font-weight: 800;
`;

const LogList = styled.div`
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
	min-height: 0;
	overflow: auto;
`;

const LogItem = styled.div`
	display: grid;
	grid-template-columns: 1.45rem minmax(0, 1fr);
	gap: 0.35rem;
	align-items: start;
	padding: 0.28rem;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.05);
	animation: logIn 180ms ease;

	> span {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 1.2rem;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.1);
		font-size: 0.56rem;
	}

	strong,
	small {
		display: block;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	small {
		color: ${colors.textMuted};
	}

	@keyframes logIn {
		from {
			opacity: 0;
			transform: translateY(-4px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}
`;

const MenuRoot = styled(Panel)`
	position: relative;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.5rem;
	overflow: visible;
`;

const MenuButtons = styled.div`
	display: flex;
	gap: 0.35rem;
	min-width: 0;
`;

const MenuCount = styled.div`
	min-width: 2rem;
	height: 2rem;
	display: flex;
	align-items: center;
	justify-content: center;
	border-radius: 999px;
	background: rgba(255, 255, 255, 0.14);
	font-weight: 800;
`;

const MenuOverlay = styled.div`
	position: absolute;
	right: 0;
	bottom: calc(100% + 0.45rem);
	z-index: 30;
	width: 22rem;
	max-width: calc(100vw - 1rem);
	animation: menuIn 160ms ease;

	@keyframes menuIn {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.98);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}
`;

const PhaseReviewRoot = styled.section`
	position: absolute;
	left: 0.75rem;
	top: 3.75rem;
	z-index: 26;
	width: min(34rem, calc(100vw - 24rem));
	max-height: calc(100vh - 8.8rem);
	display: grid;
	grid-template-rows: auto auto auto minmax(0, 1fr);
	gap: 0.55rem;
	padding: 0.7rem;
	border: 1px solid rgba(255, 255, 255, 0.16);
	border-radius: 7px;
	background: rgba(10, 12, 18, 0.95);
	box-shadow: 0 24px 70px rgba(0, 0, 0, 0.42);
	animation: reviewIn 240ms ease;

	@keyframes reviewIn {
		from {
			opacity: 0;
			transform: translateX(-12px) scale(0.985);
		}
		to {
			opacity: 1;
			transform: translateX(0) scale(1);
		}
	}
`;

const PhaseReviewFocus = styled.article<{ role?: RoleName }>`
	display: grid;
	grid-template-columns: 2rem minmax(0, 1fr);
	gap: 0.55rem;
	padding: 0.62rem;
	border: 1px solid rgba(255, 255, 255, 0.18);
	border-left: 4px solid ${p => (p.role ? colors.role[p.role] : colors.boardBorder)};
	border-radius: 7px;
	background: linear-gradient(135deg, rgba(255, 255, 255, 0.09), rgba(255, 255, 255, 0.035)), rgba(0, 0, 0, 0.2);
	box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.04);
	animation: phaseFocusIn 320ms ease;

	p {
		margin: 0.22rem 0 0;
		color: ${colors.textMuted};
		font-size: 0.68rem;
		line-height: 1.35;
	}

	> div:first-of-type {
		width: 1.78rem;
		height: 1.78rem;
	}

	@keyframes phaseFocusIn {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.985);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}
`;

const PhaseReviewControls = styled.div`
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto;
	align-items: center;
	gap: 0.35rem;

	span {
		color: ${colors.textMuted};
		font-size: 0.6rem;
		font-weight: 850;
		text-align: center;
	}

	button {
		min-width: 4rem;
	}
`;

const PhaseReviewList = styled.div`
	display: flex;
	flex-direction: column;
	gap: 0.42rem;
	min-height: 0;
	overflow: auto;
	padding-right: 0.15rem;
`;

const PhaseReviewEvent = styled.article<{ role?: RoleName }>`
	display: grid;
	grid-template-columns: 1.8rem minmax(0, 1fr);
	gap: 0.45rem;
	padding: 0.5rem;
	border: 1px solid rgba(255, 255, 255, 0.11);
	border-left: 3px solid ${p => (p.role ? colors.role[p.role] : colors.boardBorder)};
	border-radius: 6px;
	background: rgba(255, 255, 255, 0.055);
	animation: phaseEventIn 220ms ease both;

	&[data-active='true'] {
		border-color: rgba(255, 255, 255, 0.28);
		background: rgba(255, 255, 255, 0.095);
	}

	p {
		margin: 0.15rem 0 0;
		color: ${colors.textMuted};
		font-size: 0.64rem;
		line-height: 1.35;
	}

	@keyframes phaseEventIn {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}
`;

const PhaseMarker = styled.div`
	width: 1.55rem;
	height: 1.55rem;
	display: flex;
	align-items: center;
	justify-content: center;
	border-radius: 50%;
	background: rgba(255, 255, 255, 0.12);
	font-weight: 900;
	font-size: 0.74rem;
`;

const PhaseReviewTitle = styled.div`
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.5rem;
	min-width: 0;

	strong {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: 0.75rem;
	}

	span {
		flex: 0 0 auto;
		color: ${colors.textMuted};
		font-size: 0.62rem;
		font-weight: 800;
	}
`;

const PhaseChipRow = styled.div`
	display: flex;
	flex-wrap: wrap;
	gap: 0.24rem;
	margin-top: 0.38rem;
`;

const PhaseChip = styled.span`
	display: inline-flex;
	align-items: center;
	gap: 0.25rem;
	max-width: 8.5rem;
	padding: 0.16rem 0.32rem;
	border-radius: 999px;
	background: rgba(255, 255, 255, 0.09);
	font-size: 0.57rem;

	span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: ${colors.textMuted};
	}

	b {
		color: ${colors.text};
	}

	&[data-tone='good'] {
		background: rgba(126, 231, 135, 0.16);
	}

	&[data-tone='bad'] {
		background: rgba(237, 28, 37, 0.16);
	}
`;

const HandDock = styled.div`
	position: absolute;
	left: calc((100vw - 23rem) / 2);
	bottom: 0.55rem;
	z-index: 18;
	width: min(52rem, calc(100vw - 25rem));
	min-width: 34rem;
	display: grid;
	grid-template-columns: 7.8rem minmax(0, 1fr) auto;
	align-items: center;
	gap: 0.55rem;
	padding: 0.42rem;
	border: 1px solid rgba(255, 255, 255, 0.14);
	border-radius: 7px;
	background: rgba(12, 14, 20, 0.92);
	box-shadow: 0 18px 60px rgba(0, 0, 0, 0.38);
	transform: translateX(-50%);
	animation: dockIn 260ms ease;

	@keyframes dockIn {
		from {
			opacity: 0;
			transform: translateX(-50%) translateY(16px);
		}
		to {
			opacity: 1;
			transform: translateX(-50%) translateY(0);
		}
	}
`;

const HandDockLabel = styled.div<{ role: RoleName }>`
	display: grid;
	grid-template-columns: auto minmax(0, 1fr);
	align-items: center;
	column-gap: 0.35rem;
	padding: 0.35rem;
	border-radius: 5px;
	background: rgba(255, 255, 255, 0.06);
	box-shadow: inset 0 0 0 2px ${p => colors.role[p.role]};

	span,
	small {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	span {
		font-size: 0.68rem;
		font-weight: 800;
	}

	small {
		grid-column: 2;
		color: ${colors.textMuted};
		font-size: 0.54rem;
	}
`;

const HandError = styled.div`
	max-width: 12rem;
	color: #ffb4b4;
	font-size: 0.62rem;
`;

const CardZoomRoot = styled.div`
	position: absolute;
	right: 24rem;
	bottom: 6.35rem;
	z-index: 40;
	width: 24rem;
	display: grid;
	grid-template-columns: 8.2rem minmax(0, 1fr);
	gap: 0.75rem;
	padding: 0.65rem;
	border: 1px solid rgba(255, 255, 255, 0.18);
	border-radius: 7px;
	background: rgba(10, 12, 18, 0.96);
	box-shadow: 0 22px 70px rgba(0, 0, 0, 0.5);
	animation: zoomIn 160ms ease;

	img {
		width: 100%;
		border-radius: 4px;
	}

	div {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	strong {
		font-size: 1rem;
	}

	span,
	small {
		color: ${colors.textMuted};
		line-height: 1.35;
	}

	@keyframes zoomIn {
		from {
			opacity: 0;
			transform: translateY(18px) scale(0.94);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}
`;

const PlayedCardRoot = styled.div<{ role: RoleName }>`
	position: absolute;
	left: 50%;
	bottom: 7rem;
	z-index: 39;
	width: min(23rem, calc(100vw - 28rem));
	display: grid;
	grid-template-columns: 4.6rem minmax(0, 1fr);
	align-items: center;
	gap: 0.62rem;
	padding: 0.48rem;
	border: 1px solid rgba(${p => colorsRGBA.role[p.role]}, 0.48);
	border-radius: 7px;
	background: rgba(12, 14, 20, 0.96);
	box-shadow:
		0 22px 70px rgba(0, 0, 0, 0.48),
		inset 0 0 0 1px rgba(255, 255, 255, 0.06);
	transform: translateX(-50%);
	pointer-events: none;
	animation: playedCardFlash 1500ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;

	img {
		width: 100%;
		aspect-ratio: 63 / 88;
		object-fit: cover;
		border-radius: 4px;
		box-shadow: 0 10px 24px rgba(0, 0, 0, 0.34);
	}

	div {
		min-width: 0;
		display: grid;
		gap: 0.18rem;
	}

	span,
	strong,
	small {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	span {
		color: ${p => colors.role[p.role]};
		font-size: 0.58rem;
		font-weight: 900;
		text-transform: uppercase;
		letter-spacing: 0;
	}

	strong {
		color: ${colors.text};
		font-size: 0.98rem;
	}

	small {
		color: ${colors.textMuted};
		font-size: 0.62rem;
		font-weight: 780;
	}

	@keyframes playedCardFlash {
		0% {
			opacity: 0;
			transform: translateX(-50%) translateY(28px) scale(0.88) rotate(-3deg);
		}
		16% {
			opacity: 1;
			transform: translateX(-50%) translateY(0) scale(1.02) rotate(0deg);
		}
		72% {
			opacity: 1;
			transform: translateX(-50%) translateY(0) scale(1) rotate(0deg);
		}
		100% {
			opacity: 0;
			transform: translateX(-50%) translateY(-32px) scale(0.96) rotate(2deg);
		}
	}
`;

const WorkerMovementRoot = styled.div`
	position: absolute;
	left: 50%;
	bottom: 5.75rem;
	z-index: 38;
	width: min(25rem, calc(100vw - 28rem));
	display: grid;
	gap: 0.32rem;
	transform: translateX(-50%);
	pointer-events: none;
`;

const WorkerMovementToast = styled.div<{ role: WorkingMiddleRole; type: CompanyWorkerType }>`
	--worker-move-delay: calc(var(--i) * 58ms);
	display: grid;
	grid-template-columns: 2.2rem minmax(0, 1fr);
	align-items: center;
	gap: 0.48rem;
	padding: 0.36rem 0.46rem;
	border: 1px solid rgba(${p => colorsRGBA.role[p.role]}, 0.48);
	border-radius: 7px;
	background: rgba(10, 12, 18, 0.94);
	box-shadow:
		0 18px 48px rgba(0, 0, 0, 0.36),
		inset 0 0 0 1px rgba(255, 255, 255, 0.06);
	animation: workerMovementToast 2500ms cubic-bezier(0.2, 0.8, 0.2, 1) var(--worker-move-delay) forwards;

	&[data-kind='company'] {
		border-color: rgba(${p => colorsRGBA.worker[p.type]}, 0.72);
	}

	&[data-kind='union'] {
		border-color: rgba(${colorsRGBA.role.workingClass}, 0.76);
	}

	&[data-kind='released'] {
		border-color: rgba(255, 255, 255, 0.28);
	}

	div {
		min-width: 0;
		display: grid;
		gap: 0.08rem;
	}

	span,
	strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	span {
		color: ${p => colors.role[p.role]};
		font-size: 0.52rem;
		font-weight: 900;
		text-transform: uppercase;
	}

	strong {
		color: ${colors.text};
		font-size: 0.68rem;
	}

	@keyframes workerMovementToast {
		0% {
			opacity: 0;
			transform: translateY(26px) scale(0.92);
		}
		12% {
			opacity: 1;
			transform: translateY(0) scale(1.02);
		}
		74% {
			opacity: 1;
			transform: translateY(calc(var(--i) * -2px)) scale(1);
		}
		100% {
			opacity: 0;
			transform: translateY(-42px) scale(0.96);
		}
	}
`;

const WorkerMovementToken = styled.div<{ role: WorkingMiddleRole; type: CompanyWorkerType }>`
	width: 2.1rem;
	height: 2.1rem;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	border-radius: 999px;
	background: ${p => colors.worker[p.type]};
	box-shadow:
		0 0 0 2px rgba(${p => colorsRGBA.role[p.role]}, 0.7),
		0 10px 24px rgba(0, 0, 0, 0.35);
	animation: workerMovementToken 720ms cubic-bezier(0.18, 0.9, 0.2, 1) var(--worker-move-delay) both;

	&[data-kind='released'] {
		background: rgba(255, 255, 255, 0.2);
	}

	@keyframes workerMovementToken {
		0% {
			transform: translateY(16px) rotate(-18deg) scale(0.65);
		}
		62% {
			transform: translateY(-6px) rotate(4deg) scale(1.12);
		}
		100% {
			transform: translateY(0) rotate(0deg) scale(1);
		}
	}
`;

const ErrorText = styled.div`
	margin-top: 0.35rem;
	padding: 0.35rem;
	border-radius: 4px;
	background: rgba(237, 28, 37, 0.18);
	color: #ffb4b4;
	font-size: 0.66rem;
`;
