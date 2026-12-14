import helmet from 'helmet';

export const apiSecurityHeaders = helmet({
  strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true },
  contentSecurityPolicy: { directives: { frameSrc: ["'self'", 'https://www.youtube.com', 'https://open.spotify.com'] } },
});
