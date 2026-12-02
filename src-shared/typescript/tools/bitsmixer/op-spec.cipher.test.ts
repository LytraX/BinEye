/** @jest-environment node */
// Every op folder of one group of categories (FOLDER_GROUPS): its spec, texts, vectors and round trips
import { describeOpFolders } from './op-spec-support';

describeOpFolders('cipher');
