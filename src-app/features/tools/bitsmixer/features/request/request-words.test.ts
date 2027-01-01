/** Whatever the host says went wrong has a sentence, and a new word of its doesn't compile here */
import '@i18n';
import type { HttpReply, RedirectStop } from '@shared/format/bitsmixer/request';
import { newRequest } from '@shared/tools/bitsmixer/projection/request';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { CertificateFault, RequestErrorCode } from '@shared/tools/bitsmixer/requests';
import { errorText, stopText } from './request-words';

const SERVER = 'https://login.example.com';
/** The sentence, and the one that says which server it was */
const CODES: Record<RequestErrorCode, [first: string, second?: string]> = {
  badRequest: ['This request can’t be sent'],
  notApproved: ['This request isn’t allowed'],
  badAnswer: ['The request changed. Press Send again'],
  badMethod: ['G T isn’t a method'],
  badAddress: ['This isn’t a web address'],
  badScheme: ['The address must begin with https:// or http://'],
  badHeader: ['The header X-A can’t be sent as it is'],
  ownHeader: ['BinEye writes the header X-A itself'],
  noValue: ['X-A has no value yet'],
  tooLargeToSend: ['The body is too large to send'],
  secretInAddress: ['X-A can’t go in the address. Use a header'],
  secretOverHttp: ['X-A can’t be sent without encryption. Use https://'],
  offline: ['This computer is offline'],
  unknownHost: ['There is no server with this name', `There is no server ${SERVER}`],
  noConnection: ['The server can’t be reached', `${SERVER} can’t be reached`],
  timeout: ['No answer in 60 seconds', `No answer from ${SERVER} in 60 seconds`],
  tls: ['No secure connection with this server', `No secure connection with ${SERVER}`],
  certificate: ['The certificate isn’t right', `${SERVER}: The certificate isn’t right`],
  noTrustList: ['This computer has no list of trusted certificates'],
  proxy: ['The proxy can’t be reached'],
  proxySignIn: ['The proxy wants a sign-in'],
  brokenOff: ['The connection broke off', `The connection to ${SERVER} broke off`],
  badReply: ['The server’s reply can’t be read', `The reply from ${SERVER} can’t be read`],
  replyTooLarge: ['The reply is over 16 MiB'],
  cancelled: ['Cancelled'],
  failed: ['The request failed'],
};
const FAULTS: Record<CertificateFault, [first: string, withDay?: string]> = {
  expired: ['The certificate has expired', 'The certificate expired on Jan 2, 2026'],
  notYetValid: ['The certificate isn’t valid yet', 'The certificate is valid from Jan 2, 2026'],
  otherName: ['The certificate is for another name'],
  untrusted: ['This computer doesn’t trust the certificate'],
  revoked: ['The certificate was revoked'],
  other: ['The certificate isn’t right'],
};
const STOPS: Record<RedirectStop, string> = {
  notAllowed: 'Not followed: the new address isn’t allowed',
  plain: 'Not followed: the new address isn’t encrypted',
  tooMany: 'Stopped after 5 redirects',
  badAddress: 'Not followed: the new address can’t be read',
};

const node = { ...newRequest(), method: 'G T' } as RequestNode;
const entries = <K extends string, V>(all: Record<K, V>) => Object.entries(all) as [K, V][];
const known = {
  wasSent: false,
  place: { in: 'header', name: 'X-A' },
  ms: 60_000,
  limit: 16 << 20,
} as const;

test.each(entries(CODES))('%s', (code, [alone, named]) => {
  const secrets = code.startsWith('secret') ? { secrets: ['X-A'] } : {};
  const error = { code, ...known, ...secrets };
  expect(errorText(node, error)).toBe(alone);
  expect(errorText(node, { ...error, server: SERVER })).toBe(named ?? alone);
});

test('a time limit that was over before there was a connection', () => {
  const error = { code: 'timeout', ...known, ms: 10_000, isConnecting: true } as const;
  expect(errorText(node, error)).toBe('No connection in 10 seconds');
});

test.each(entries(FAULTS))('a certificate: %s', (fault, [alone, withDay]) => {
  const error = { code: 'certificate', wasSent: false, fault } as const;
  expect(errorText(node, error)).toBe(alone);
  const faultAt = new Date(2026, 0, 2, 12).getTime();
  expect(errorText(node, { ...error, faultAt })).toBe(withDay ?? alone);
});

test.each(entries(STOPS))('a redirect that is the reply: %s', (stoppedAt, text) => {
  const headers = [{ name: 'location', value: 'http://a.example/' }];
  const reply = { stoppedAt, headers } as unknown as HttpReply;
  expect(stopText(reply)).toEqual([text, 'http://a.example/']);
  expect(stopText({ ...reply, covered: ['API_KEY'] })).toEqual([text]);
});
