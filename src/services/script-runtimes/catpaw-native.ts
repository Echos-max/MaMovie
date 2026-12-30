import { requireOptionalNativeModule } from 'expo';
import { setCatPawRuntimeLoader, type CatPawRuntime } from './catpaw-runtime';

setCatPawRuntimeLoader(() => requireOptionalNativeModule<CatPawRuntime>('MarcoCatPaw'));
