'use server';

import {submitApplication as submitPublicApplication}
from '@/app/careers/[id]/actions';

export async function submitCareerApplication(fd:FormData){
    return submitPublicApplication(fd);
}

export async function submitApplication(fd:FormData){
    return submitPublicApplication(fd);
}