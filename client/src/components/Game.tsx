import { GameContextProvider } from 'client/utils/useGame';

import PlaySurface from './PlaySurface';

const Game: React.FC = () => {
	return (
		<GameContextProvider>
			<PlaySurface />
		</GameContextProvider>
	);
};

export default Game;
