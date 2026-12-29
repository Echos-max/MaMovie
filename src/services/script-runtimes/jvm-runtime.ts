import { requireOptionalNativeModule } from 'expo';
import { setCspJvmModuleLoader, type CspJvmModule } from '../source-adapters/csp-jvm-port';

setCspJvmModuleLoader(() => requireOptionalNativeModule<CspJvmModule>('MarcoJVM'));
