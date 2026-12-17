'use server';

export async function submitCareerApplication(_fd:FormData){
    return {
        error:'Please apply through the public JAAD Logistics Careers page.'
    };
}

export async function submitApplication(fd:FormData){
    return submitCareerApplication(fd);
}