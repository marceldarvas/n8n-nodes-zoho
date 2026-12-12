// ABOUTME: Integration tests for the Zoho Email node's execute(): region-aware host and JSON send body.
// ABOUTME: Runs the real node and helpers; only the OAuth2 HTTP boundary is stubbed.

import { NodeApiError } from 'n8n-workflow';
import { ZohoEmail } from '../ZohoEmail.node';
import { createExecuteContext } from '../../test/executeContext';

describe('ZohoEmail execute', () => {
	const node = new ZohoEmail();

	const sendParameters = {
		operation: 'sendEmail',
		accountId: '42',
		fromAddress: 'from@example.com',
		toAddress: 'to@example.com',
		ccAddress: '',
		bccAddress: '',
		subject: 'Hello',
		content: '<p>Hi</p>',
		mailFormat: 'html',
		askReceipt: 'no',
		encoding: '',
		isSchedule: false,
		scheduleType: 1,
		timeZone: '',
		scheduleTime: '',
	};

	it('sends the message as a JSON body to the Mail host of the credential region', async () => {
		const { context, requestOAuth2 } = createExecuteContext(
			sendParameters,
			'https://accounts.zoho.eu/oauth/v2/token',
		);
		requestOAuth2.mockResolvedValue({ status: { code: 200 }, data: { messageId: 'm1' } });

		const [output] = await node.execute.call(context);

		expect(requestOAuth2.mock.calls[0][1]).toEqual({
			method: 'POST',
			baseURL: 'https://mail.zoho.eu/api',
			uri: '/accounts/42/messages',
			body: {
				fromAddress: 'from@example.com',
				toAddress: 'to@example.com',
				subject: 'Hello',
				content: '<p>Hi</p>',
				mailFormat: 'html',
				askReceipt: 'no',
			},
			json: true,
		});
		expect(output).toEqual([
			{ json: { status: { code: 200 }, data: { messageId: 'm1' } }, pairedItem: { item: 0 } },
		]);
	});

	it('uses the US Mail host for a US credential', async () => {
		const { context, requestOAuth2 } = createExecuteContext(
			sendParameters,
			'https://accounts.zoho.com/oauth/v2/token',
		);
		requestOAuth2.mockResolvedValue({ status: { code: 200 } });

		await node.execute.call(context);

		expect(requestOAuth2.mock.calls[0][1].baseURL).toBe('https://mail.zoho.com/api');
	});

	it('throws when Zoho answers HTTP 200 with an error code', async () => {
		const { context, requestOAuth2 } = createExecuteContext(sendParameters);
		requestOAuth2.mockResolvedValue({ code: 500, message: 'Invalid account' });

		await expect(node.execute.call(context)).rejects.toThrow(NodeApiError);
	});
});
