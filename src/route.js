// Volta roteirizada de 60 s: comandos gravados de entrada (frente, lado, subida, giro e
// inclinação do mouse), integrados em passos fixos de 1/60 s. Anda no plano, à altura
// dos olhos, do portal até o ídolo e volta o olhar para a nave. Cada linha:
// [duração s, frente, lado, subida, giro °/s, inclinação °/s, correr]
export const ROUTE_START = { pos: [0, 1.6, 90], yaw: 0, pitch: 8 };
export const ROUTE = [
  [1.0, 0, 0, 0, 0, 0, 0],            // parado diante da via processional
  [2.0, 0, 0, 0, -15, 0, 0],          // olha os adoradores à direita
  [4.0, 0, 0, 0, 15, 0, 0],           // varre para a esquerda
  [2.0, 0, 0, 0, -15, 0, 0],          // volta ao eixo
  [8.0, 1, 0, 0, 0, 1.5, 0],          // a via sobre o espelho d'água, erguendo o olhar
  [8.0, 1, 0, 0, 0, -1.5, 0],
  [7.0, 0, 0.2, 0, 5.5, 0, 0],        // passo lateral na soleira, girando para a arena
  [10.0, 0.7, 0, 0, -5, 0, 0],        // atravessa a arena
  [8.0, 0.55, 0, 0, 1.5, 1.5, 0],     // aproxima-se do ídolo
  [5.0, 0, 0, 0, 0, 3.6, 0],          // ergue o olhar para a abóbada
  [5.0, 0, 0, 0, 36, -7.2, 0],        // vira e olha a nave de volta
];
export const ROUTE_SECONDS = ROUTE.reduce((s, c) => s + c[0], 0);
export const RATE = 60;

export function commandAt(t) {
  let acc = 0;
  for (const c of ROUTE) {
    if (t < acc + c[0]) return c;
    acc += c[0];
  }
  return null;
}

// Rajadas de 8 quadros consecutivos (cintilação, serrilhado, surgimento, fantasma).
export const BURSTS = [9.0, 30.0, 47.0];
