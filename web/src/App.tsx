import { useReducer } from 'react';
import Lobby from './components/Lobby';
import TableScreen from './components/TableScreen';
import { reducer } from './game/engine';

export default function App() {
  const [game, dispatch] = useReducer(reducer, null);

  return game ? (
    <TableScreen game={game} dispatch={dispatch} />
  ) : (
    <Lobby onStart={() => dispatch({ type: 'START' })} />
  );
}
