import helmet from 'helmet';

export function createSecurityMiddleware(isProduction: boolean) {
  return helmet({
    xPoweredBy: false,
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: isProduction ? ["'self'"] : ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: isProduction ? ["'self'"] : ["'self'", 'ws:', 'http://127.0.0.1:5173', 'http://localhost:5173'],
        workerSrc: ["'self'", 'blob:'],
        frameSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        // Must be null on http://127.0.0.1 localhost so browsers do not upgrade to https://
        upgradeInsecureRequests: null,
      },
    },
  });
}
