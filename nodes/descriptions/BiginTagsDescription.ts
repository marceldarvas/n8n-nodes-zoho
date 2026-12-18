// ABOUTME: n8n parameter definitions for the Bigin Tag resource.
// ABOUTME: Shown when resource is Tag; operations are handled in BiginTagOperations.ts.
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
			{
				name: 'Delete Tag',
				value: 'deleteTags',
				description: 'Delete one or more tags from a module by ID (or resolve names via the tag list)',
				action: 'Delete tags of a module',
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
		displayOptions: showTag(['listTags', 'createTags', 'addTags', 'removeTags', 'getRecordTags', 'deleteTags']),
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
		displayOptions: showTag(['createTags']),
		default: '',
		placeholder: 'e.g. TagA, TagB',
		description: 'Comma-separated names of the tags to create. Names are not hardcoded anywhere; pass what your org uses.',
	},
	{
		displayName: 'Tags',
		name: 'tagSelect',
		type: 'multiOptions',
		typeOptions: {
			loadOptionsMethod: 'getTagNameOptions',
			loadOptionsDependsOn: ['tagModule'],
		},
		displayOptions: showTag(['addTags', 'removeTags']),
		default: [],
		description:
			'Existing tags of the selected module, read live from Bigin. Choose from the list, or specify by expression. Combined with Tag Names below.',
	},
	{
		displayName: 'Tag Names',
		name: 'tagNames',
		type: 'string',
		displayOptions: showTag(['addTags', 'removeTags']),
		default: '',
		placeholder: 'e.g. TagA, TagB',
		description:
			'Optional comma-separated tag names, added to the tags picked above. For Add Tags, a name that does not exist yet can only be typed here (it is created when Create Missing Tags is on). Provide at least one tag overall.',
	},
	{
		displayName: 'Tags',
		name: 'tagIdSelect',
		type: 'multiOptions',
		typeOptions: {
			loadOptionsMethod: 'getTagIdOptions',
			loadOptionsDependsOn: ['tagModule'],
		},
		displayOptions: showTag(['deleteTags']),
		default: [],
		description:
			'Tags to delete, read live from Bigin for the selected module. Choose from the list, or specify IDs by expression. Combined with Tag IDs / Tag Names below.',
	},
	{
		displayName: 'Tag Names',
		name: 'tagNames',
		type: 'string',
		displayOptions: showTag(['deleteTags']),
		default: '',
		placeholder: 'e.g. TagA, TagB',
		description:
			'Optional. If Tag IDs are empty, each name is resolved against this module\'s tag list (case-insensitive, like Bigin) and that ID is deleted. Provide at least one ID or name.',
	},
	{
		displayName: 'Tag IDs',
		name: 'tagIds',
		type: 'string',
		displayOptions: showTag(['addTags', 'deleteTags']),
		default: '',
		description:
			'Comma-separated tag IDs. IDs differ per org; they are never hardcoded. For Add Tags they are optional; if given, give one per tag name, in the order typed names then dropdown picks. For Delete Tag they are preferred; if empty, Tag Names are resolved via the module list.',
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
		displayOptions: showTag(['listTags', 'createTags', 'addTags', 'removeTags', 'getRecordTags', 'deleteTags']),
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
					'Bigin API version for the tag call. v2 (default) supports every operation. v1 supports List Tags, Create Tags and Get Tags of Records only (the Pipeline module is sent as "Deals" on v1); Add/Remove/Delete Tags need v2.',
			},
		],
	},
];
