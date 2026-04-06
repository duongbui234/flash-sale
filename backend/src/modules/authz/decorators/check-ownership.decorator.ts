import { SetMetadata } from '@nestjs/common';

export const RESOURCE_TYPE_KEY = 'resourceType';
export const CheckOwnership = (resourceType: 'product' | 'order' | 'shop') => 
    SetMetadata(RESOURCE_TYPE_KEY, resourceType);
