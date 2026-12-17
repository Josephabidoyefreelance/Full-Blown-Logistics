'use server';

import { createServiceRoleClient } from '@/lib/admin-security';

const MAX_PDF = 2 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function validPdf(file: File): Promise<boolean> {
    if (
        file.size < 8 ||
        file.size > MAX_PDF ||
        file.type !== 'application/pdf' ||
        !file.name.toLowerCase().endsWith('.pdf')
    ) return false;

    const header = await file.slice(0, 5).text();
    return header === '%PDF-';
}

export async function submitApplication(fd: FormData) {
    const text = (key: string) =>
        String(fd.get(key) || '').trim();

    const postingId = text('posting_id').toLowerCase();
    const name = text('name');
    const email = text('email');
    const phone = text('phone');
    const location = text('location');
    const note = text('message');

    if (
        !UUID.test(postingId) ||
        name.length < 2 ||
        name.length > 160 ||
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        phone.length < 5 ||
        phone.length > 50 ||
        location.length > 250 ||
        note.length > 10000
    ) {
        return { error: 'Please check your application details.' };
    }

    const cv = fd.get('cv');
    const cover = fd.get('cover_letter');

    if (
        !(cv instanceof File) ||
        !(cover instanceof File) ||
        !(await validPdf(cv)) ||
        !(await validPdf(cover))
    ) {
        return {
            error: 'Upload both your CV and cover letter as PDF files, maximum 2 MB each.'
        };
    }

    const db = createServiceRoleClient();

    const { data: posting, error: postingError } = await db
        .from('career_postings')
        .select('id,company_id')
        .eq('id', postingId)
        .maybeSingle();

    if (postingError || !posting) {
        return { error: 'This vacancy is unavailable.' };
    }

    const { data: internal, error: companyError } = await db.rpc(
        'jaad_is_internal_career_company',
        { p_company_id: posting.company_id }
    );

    if (companyError || internal !== true) {
        return { error: 'This vacancy is unavailable.' };
    }

    const cvPath = `incoming/${postingId}/${crypto.randomUUID()}.pdf`;
    const coverPath = `incoming/${postingId}/${crypto.randomUUID()}.pdf`;

    const bucket = db.storage.from('applicant-cvs');
    const uploaded: string[] = [];
    let submissionStarted = false;

    try {
        for (const [path, file] of [
            [cvPath, cv],
            [coverPath, cover]
        ] as const) {
            const { error } = await bucket.upload(path, file, {
                contentType: 'application/pdf',
                upsert: false
            });

            if (error) throw new Error('Upload failed');

            uploaded.push(path);
        }

        submissionStarted = true;

        const { data, error } = await db.rpc(
            'jaad_submit_career_application_v2',
            {
                p_posting_id: postingId,
                p_name: name,
                p_email: email,
                p_phone: phone,
                p_location: location,
                p_cover_note: note,
                p_cv_path: cvPath,
                p_cover_letter_path: coverPath
            }
        );

        if (error || !data) {
            throw new Error('Application submission failed');
        }

        return { error: null };

    } catch {
        if (!submissionStarted && uploaded.length) {
            await bucket.remove(uploaded);
        }

        return {
            error: 'Unable to confirm your application. Please contact JAAD Logistics if the problem continues.'
        };
    }
}