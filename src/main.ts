import './styles.css';
import { Game } from './game/Game.ts';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
if (!canvas) throw new Error('missing #game-canvas');
new Game(canvas);
