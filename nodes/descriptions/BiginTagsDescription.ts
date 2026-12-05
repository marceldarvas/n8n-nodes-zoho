import type { INodeProperties } from 'n8n-workflow';

const showTag = (operations: string[]) => ({
	show: { resource: ['tag'], operation: operations },
});

export const tagsOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['tag'] } },
		options: [
			{
				name: 'List Tags',
				value: 'listTags',
				description: 'List the tags defined for a module',
				action: 'List tags of a module',
			},
			{
				name: 'Create Tags',
				value: 'createTags',
				description: 'Create one or more tags in a module (does not assign them)',
				action: 'Create tags in a module',
			},
			{
				name: 'Add Tags to Records',
				value: 'addTags',
				description: 'Add tags to records; returns one result per record',
				action: 'Add tags to records',
			},
			{
				name: 'Remove Tags From Records',
				value: 'removeTags',
				description: 'Remove tags from records; returns one result per record',
				action: 'Remove tags from records',
			},
			{
				name: 'Get Tags of Records',
				value: 'getRecordTags',
				description: 'Read the tags of records by ID; returns one item per record ID',
				action: 'Get tags of records',
			},
		],
		default: 'listTags',
	},
];

export const tagsFields: INodeProperties[] = [
	{
		displayName: 'Module',
		name: 'tagModule',
		type: 'options',
		required: true,
		displayOptions: showTag(['listTags', 'createTags', 'addTags', 'removeTags', 'getRecordTags']),
		options: [
			{ name: 'Contact', value: 'Contacts' },
			{ name: 'Company (Account)', value: 'Accounts' },
			{ name: 'Pipeline (Deal)', value: 'Pipelines' },
			{ name: 'Product', value: 'Products' },
			{ name: 'Task', value: 'Tasks' },
			{ name: 'Event', value: 'Events' },
			{ name: 'Call', value: 'Calls' },
		],
		default: 'Contacts',
		description: 'Module the tags belong to. Tags are defined per module.',
	},
	{
		displayName: 'Tag Names',
		name: 'tagNames',
		type: 'string',
		required: true,
		displayOptions: showTag(['createTags', 'addTags', 'removeTags']),
		default: '',
		placeholder: 'e.g. TagA, TagB',
		description: 'Comma-separated tag names. Names are not hardcoded anywhere; pass what your org uses.',
	},
	{
		displayName: 'Tag IDs',
		name: 'tagIds',
		type: 'string',
		displayOptions: showTag(['addTags']),
		default: '',
		description:
			'Optional comma-separated tag IDs, in the same order as the tag names. Tag IDs differ per org; leave empty to send names only.',
	},
	{
		displayName: 'Record IDs',
		name: 'recordIds',
		type: 'string',
		required: true,
		displayOptions: showTag(['addTags', 'removeTags', 'getRecordTags']),
		default: '',
		description:
			'Comma-separated record IDs. Add/remove send up to 500 IDs per API call (more are split into separate calls, never retried); Get Tags reads 100 IDs per call.',
	},
	{
		displayName: 'Overwrite Existing Tags',
		name: 'overWrite',
		type: 'boolean',
		displayOptions: showTag(['addTags']),
		default: false,
		description:
			'Whether to replace the records\' existing tags with the given tags. Off (default) keeps the existing tags and adds the new ones.',
	},
	{
		displayName: 'Create Missing Tags',
		name: 'createMissingTags',
		type: 'boolean',
		displayOptions: showTag(['addTags']),
		default: false,
		description:
			'Whether to let Bigin create tags that do not exist yet. Bigin\'s add-tags call silently creates any unknown tag name (a typo becomes a new tag). Off (default) checks the module\'s tag list first and stops before writing if a name is missing.',
	},
	{
		displayName: 'Options',
		name: 'tagOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: showTag(['listTags', 'createTags', 'addTags', 'removeTags', 'getRecordTags']),
		options: [
			{
				displayName: 'API Version',
				name: 'apiVersion',
				type: 'options',
				options: [
					{ name: 'v2 (Documented Tag Endpoints)', value: 'v2' },
					{ name: 'v1', value: 'v1' },
				],
				default: 'v2',
				description:
					'Bigin API version for the tag call. v2 (default) supports every operation. v1 supports List Tags, Create Tags and Get Tags of Records only (the Pipeline module is sent as "Deals" on v1); Add/Remove Tags need v2.',
			},
		],
	},
];
