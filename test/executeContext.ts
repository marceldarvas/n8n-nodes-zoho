// ABOUTME: Builds a fake n8n IExecuteFunctions for running a node's real execute() in tests.
// ABOUTME: Only the OAuth2 HTTP boundary (helpers.requestOAuth2) is stubbed; callers inspect its calls.

import type { IDataObject, IExecuteFunctions, INode } from 'n8n-workflow';

export interface ExecuteContextFixture {
	context: IExecuteFunctions;
	requestOAuth2: jest.Mock;
}

const testNode: INode = {
	id: 'test-node-id',
	name: 'Test Node',
	type: 'n8n-nodes-zoho.test',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

/**
 * Creates an execute context for one input item with the given node parameters.
 * Parameters absent from `parameters` resolve to the fallback passed by the node; with no
 * fallback they throw, as n8n does for parameters hidden by displayOptions.
 */
export const createExecuteContext = (
	parameters: IDataObject,
	accessTokenUrl = 'https://accounts.zoho.eu/oauth/v2/token',
): ExecuteContextFixture => {
	const requestOAuth2 = jest.fn();
	const context = {
		getInputData: () => [{ json: {} }],
		getNode: () => testNode,
		getNodeParameter: (name: string, _itemIndex: number, fallback?: unknown) => {
			if (name in parameters) {
				return parameters[name];
			}
			if (fallback === undefined) {
				throw new Error(`Could not get parameter "${name}"`);
			}
			return fallback;
		},
		getCredentials: jest.fn().mockResolvedValue({ accessTokenUrl }),
		continueOnFail: () => false,
		helpers: { requestOAuth2 },
	} as unknown as IExecuteFunctions;
	return { context, requestOAuth2 };
};
